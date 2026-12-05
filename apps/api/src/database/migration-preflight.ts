import type { DatabaseSession } from './database.service';
import { businessMigrationSources, migrationChecksum, ocrMigrationFiles, ocrMigrationSource } from './migration-sources';
import { inspectSnapshotLookup, isSnapshotLookupUsable, SNAPSHOT_LOOKUP_CHECKSUM, SNAPSHOT_LOOKUP_DEFINITION,
  SNAPSHOT_LOOKUP_INDEX, SNAPSHOT_LOOKUP_MIGRATION } from './snapshot-lookup-index';

type Outcome = 'PASS' | 'WARN' | 'BLOCKED' | 'FAIL';
export type PreflightTarget = 'staging' | 'fixture';
type Finding = { status: Exclude<Outcome, 'PASS'>; code: string; message: string };
type MigrationFile = { name: string; checksum: string };
type LedgerRow = { name: string | null; checksum: string | null };
type Ledger = {
  state: 'present' | 'missing' | 'incompatible';
  recorded: LedgerRow[];
  pending: string[];
  missingBeforeApplied: string[];
  unexpected: string[];
  duplicates: string[];
  checksumMismatches: { name: string; expected: string; actual: string | null }[];
  malformedRows: number;
};
type IndexReport = {
  status: 'ABSENT' | 'MATCH' | 'CONFLICT' | 'UNUSABLE';
  relationKind: string | null;
  valid: boolean | null;
  ready: boolean | null;
  live: boolean | null;
  expectedDefinition: string;
  definitionMatches: boolean | null;
  observedDefinitionSha256: string | null;
  snapshotTablePresent: boolean;
};

const QA_MIGRATION = {
  name: '023_production_snapshot_lot_lookup.sql',
  checksum: '4a4fb169cf96ae4287418a5ba425ad5525af17b4af09dbe1f8d3bd4d4f37d7da',
};
const ledgerTables = { business: 'sobatnira._migrations', ocr: 'public.sobatnira_migrations' } as const;
type LedgerKind = keyof typeof ledgerTables;
const severity: Record<Outcome, number> = { PASS: 0, WARN: 1, BLOCKED: 2, FAIL: 3 };
const validDigest = (value: string | null): value is string => value !== null && /^[a-f0-9]{64}$/.test(value);

const identityQuery = `SELECT pg_catalog.current_database() AS database,
  pg_catalog.current_setting('transaction_read_only') = 'on' AS read_only,
  pg_catalog.current_setting('transaction_isolation') = 'repeatable read' AS repeatable_read,
  pg_catalog.current_setting('server_version_num')::integer AS server_version`;

export async function buildMigrationInventory() {
  const withChecksumOnly = ({ name, checksum }: MigrationFile) => ({ name, checksum });
  const business = businessMigrationSources().map(withChecksumOnly);
  const ocr = (await Promise.all((await ocrMigrationFiles()).map(ocrMigrationSource))).map(withChecksumOnly);
  return { business, ocr, sha256: migrationChecksum(JSON.stringify({ business, ocr })) };
}

export type MigrationInventory = Awaited<ReturnType<typeof buildMigrationInventory>>;
export type PreflightReport = {
  schemaVersion: 1;
  target: PreflightTarget;
  checkedAt: string;
  status: Outcome;
  inventory: MigrationInventory | null;
  database: { readOnly: true; isolation: 'repeatable read'; serverVersionNumber: number } | null;
  ledgers: Record<LedgerKind, Ledger> | null;
  qaHistory: { name: string; expectedChecksum: string; state: 'ABSENT' | 'VERIFIED' | 'MISMATCH' } | null;
  index: IndexReport | null;
  findings: Finding[];
};

export function emptyPreflightReport(target: PreflightTarget): PreflightReport {
  return { schemaVersion: 1, target, checkedAt: new Date().toISOString(), status: 'PASS',
    inventory: null, database: null, ledgers: null, qaHistory: null, index: null, findings: [] };
}

export function addFinding(report: PreflightReport, status: Finding['status'], code: string, message: string) {
  report.findings.push({ status, code, message });
  if (severity[status] > severity[report.status]) report.status = status;
}

async function inspectLedger(db: DatabaseSession, report: PreflightReport, kind: LedgerKind, files: MigrationFile[]) {
  const table = ledgerTables[kind];
  const result: Ledger = { state: 'missing', recorded: [], pending: files.map(({ name }) => name),
    missingBeforeApplied: [], unexpected: [], duplicates: [], checksumMismatches: [], malformedRows: 0 };
  const blocked = (code: string, message: string) => addFinding(report, 'BLOCKED', `${kind}_${code}`, message);
  const { rows: [shape] } = await db.query<{ kind: string; rls: boolean; name_text: boolean; checksum_text: boolean }>(`
    SELECT c.relkind AS kind, c.relrowsecurity AS rls,
      EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = c.oid AND NOT a.attisdropped
        AND a.attname = 'name' AND a.atttypid = 'pg_catalog.text'::pg_catalog.regtype) AS name_text,
      EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = c.oid AND NOT a.attisdropped
        AND a.attname = 'checksum' AND a.atttypid = 'pg_catalog.text'::pg_catalog.regtype) AS checksum_text
    FROM pg_catalog.pg_class c WHERE c.oid = pg_catalog.to_regclass($1)`, [table]);
  if (!shape) {
    blocked('ledger_missing', `The ${kind} migration ledger is absent. Confirm target provenance before an initial install.`);
    return result;
  }
  result.state = 'incompatible';
  if (shape.kind !== 'r' || shape.rls || !shape.name_text) {
    blocked('ledger_shape', `The ${kind} ledger must be an ordinary table with a text name column and unrestricted row visibility.`);
    return result;
  }
  if (!shape.checksum_text) {
    blocked('ledger_checksum_column', `The ${kind} ledger has no text checksum column. Review its history before rollout.`);
  } else {
    result.state = 'present';
  }
  const { rows } = await db.query<LedgerRow>(`SELECT name, ${shape.checksum_text ? 'checksum' : 'NULL::text AS checksum'}
    FROM ${table} ORDER BY name, checksum NULLS FIRST LIMIT 1001`, []);
  if (rows.length > 1000) {
    result.state = 'incompatible';
    blocked('ledger_too_large', `The ${kind} ledger exceeded the 1000-row inspection limit.`);
    return result;
  }

  const expected = new Map(files.map(file => [file.name, file.checksum]));
  if (kind === 'business') expected.set(QA_MIGRATION.name, QA_MIGRATION.checksum);
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  const unexpected = new Set<string>();
  for (const { name, checksum } of rows) {
    const safeName = name && (expected.has(name) || /^\d+_[a-z0-9_]{1,120}\.sql$/.test(name)) ? name : null;
    const safeChecksum = validDigest(checksum) ? checksum : null;
    result.recorded.push({ name: safeName, checksum: safeChecksum });
    if (!safeName || (checksum !== null && !safeChecksum)) result.malformedRows++;
    if (!safeName) continue;
    if (seen.has(safeName)) duplicates.add(safeName);
    seen.add(safeName);
    const wanted = expected.get(safeName);
    if (!wanted) unexpected.add(safeName);
    else if (wanted !== safeChecksum) result.checksumMismatches.push({ name: safeName, expected: wanted, actual: safeChecksum });
  }
  result.unexpected = [...unexpected];
  result.duplicates = [...duplicates];
  result.pending = files.filter(({ name }) => !seen.has(name)).map(({ name }) => name);
  const lastRecorded = files.findLastIndex(({ name }) => seen.has(name));
  result.missingBeforeApplied = files.slice(0, lastRecorded + 1).filter(({ name }) => !seen.has(name)).map(({ name }) => name);
  if (result.malformedRows) blocked('malformed_records', `The ${kind} ledger contains malformed records.`);
  if (result.duplicates.length) blocked('duplicate_records', `The ${kind} ledger contains repeated filenames.`);
  if (result.unexpected.length) blocked('unexpected_records', `The ${kind} ledger contains unrecognized filenames.`);
  if (result.checksumMismatches.length) blocked('checksum_mismatch', `Recorded ${kind} checksums are missing or differ from expected.`);
  if (result.missingBeforeApplied.length) blocked('ledger_gap', `The ${kind} ledger has missing files before its latest recorded migration.`);
  if (result.pending.length) addFinding(report, 'WARN', `${kind}_pending`, `The ${kind} ledger has pending release migrations.`);
  return result;
}

async function inspectIndex(db: DatabaseSession, report: PreflightReport, business: Ledger) {
  const observed = await inspectSnapshotLookup(db);
  const { rows: [{ present }] } = await db.query<{ present: boolean }>(`
    SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_class c
      WHERE c.oid = pg_catalog.to_regclass('sobatnira.production_calculation_snapshots') AND c.relkind = 'r') AS present`, []);
  const definitionMatches = observed ? observed.definition === SNAPSHOT_LOOKUP_DEFINITION : null;
  const status = !observed ? 'ABSENT' : observed.kind !== 'i' ? 'CONFLICT'
    : !isSnapshotLookupUsable(observed) ? 'UNUSABLE' : definitionMatches ? 'MATCH' : 'CONFLICT';
  report.index = { status, relationKind: observed?.kind ?? null, valid: observed?.valid ?? null,
    ready: observed?.ready ?? null, live: observed?.live ?? null, expectedDefinition: SNAPSHOT_LOOKUP_DEFINITION,
    definitionMatches, observedDefinitionSha256: observed?.definition ? migrationChecksum(observed.definition) : null,
    snapshotTablePresent: present };
  const qaRecords = business.recorded.filter(row => row.name === QA_MIGRATION.name);
  const qaState = !qaRecords.length ? 'ABSENT' : qaRecords.every(row => row.checksum === QA_MIGRATION.checksum)
    ? 'VERIFIED' : 'MISMATCH';
  report.qaHistory = { name: QA_MIGRATION.name, expectedChecksum: QA_MIGRATION.checksum, state: qaState };
  if (qaState !== 'ABSENT') {
    addFinding(report, qaState === 'VERIFIED' ? 'WARN' : 'BLOCKED', 'qa_history',
      qaState === 'VERIFIED' ? 'The ledger contains the known QA-only migration.' : 'The QA-only migration checksum differs.');
    // Release has its own 023 migration. Only the shared history through 022 is a QA prerequisite.
    if (business.pending.some(name => name < '023_')) {
      addFinding(report, 'BLOCKED', 'qa_prerequisite_gap', 'The QA ledger does not contain all preceding business migrations.');
    }
  }
  if (business.recorded.some(({ name }) => name === '017_production_batches.sql') && !present) {
    addFinding(report, 'BLOCKED', 'snapshot_table_missing', 'The snapshot table is absent after its creation migration was recorded.');
  }
  if (status === 'UNUSABLE' || status === 'CONFLICT') {
    addFinding(report, 'BLOCKED', 'snapshot_index_' + status.toLowerCase(), 'The same-name object cannot satisfy release migration 024.');
    return;
  }
  const alreadyRecorded = business.recorded.some(({ name }) => name === SNAPSHOT_LOOKUP_MIGRATION);
  if (status === 'ABSENT' && (alreadyRecorded || qaState !== 'ABSENT')) {
    addFinding(report, 'BLOCKED', 'snapshot_index_missing', 'The snapshot index is absent despite a recorded index migration.');
  } else if (status === 'MATCH' && !alreadyRecorded) {
    addFinding(report, 'WARN', 'snapshot_index_adoptable', 'The repaired runner can adopt the verified index when release 024 is pending.');
  }
}

export async function inspectMigrationPreflight(db: DatabaseSession, expectedDatabase: string,
  report: PreflightReport, inventory: MigrationInventory, inspectQueues?: () => Promise<void>) {
  report.inventory = inventory;
  if (inventory.business.find(file => file.name === SNAPSHOT_LOOKUP_MIGRATION)?.checksum !== SNAPSHOT_LOOKUP_CHECKSUM) {
    addFinding(report, 'BLOCKED', 'release_024_source_checksum', 'Local release migration 024 is missing or its canonical checksum differs.');
  }
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY', []);
  try {
    const { rows: [session] } = await db.query<{
      database: string; read_only: boolean; repeatable_read: boolean; server_version: number;
    }>(identityQuery, []);
    if (!session?.read_only || !session.repeatable_read) {
      addFinding(report, 'FAIL', 'unsafe_transaction', 'The database did not confirm a read-only repeatable-read transaction.');
      return report;
    }
    if (session.database !== expectedDatabase) {
      addFinding(report, 'BLOCKED', 'database_identity_mismatch', 'The connected database differs from the configured database.');
      return report;
    }
    report.database = { readOnly: true, isolation: 'repeatable read', serverVersionNumber: session.server_version };
    const business = await inspectLedger(db, report, 'business', inventory.business);
    const ocr = await inspectLedger(db, report, 'ocr', inventory.ocr);
    report.ledgers = { business, ocr };
    await inspectIndex(db, report, business);
    await inspectQueues?.();
    return report;
  } finally {
    await db.query('ROLLBACK', []);
  }
}

export function formatPreflightMarkdown(report: PreflightReport) {
  const lines = ['# Migration rollout preflight', '', `**Result** ${report.status}`, '',
    `**Target class** ${report.target}`, '', `**Checked at** ${report.checkedAt}`, '',
    `**Inventory SHA-256** ${report.inventory?.sha256 ?? 'Unavailable'}`, ''];
  if (report.database) {
    lines.push(`PostgreSQL version number ${report.database.serverVersionNumber}. Inspection used a read-only repeatable-read transaction.`, '');
  }
  lines.push('## Findings', '');
  if (report.findings.length) {
    lines.push(...report.findings.map(f => `- **${f.status}** \`${f.code}\` — ${f.message}`));
  } else lines.push('No compatibility findings.');
  if (report.ledgers) {
    for (const kind of ['business', 'ocr'] as const) {
      const ledger = report.ledgers[kind];
      lines.push('', `## ${kind === 'business' ? 'Business' : 'OCR'} ledger`, '',
        `State ${ledger.state}. Recorded ${ledger.recorded.length}. Pending ${ledger.pending.length}.`, '',
        `- Pending files — ${ledger.pending.join(', ') || 'None'}`,
        `- Missing before applied — ${ledger.missingBeforeApplied.join(', ') || 'None'}`,
        `- Unexpected files — ${ledger.unexpected.join(', ') || 'None'}`,
        `- Duplicate records — ${ledger.duplicates.join(', ') || 'None'}`,
        `- Checksum mismatches — ${ledger.checksumMismatches.map(row => row.name).join(', ') || 'None'}`);
    }
  }
  if (report.index) {
    const i = report.index;
    lines.push('', '## Snapshot index', '',
      `- \`sobatnira.${SNAPSHOT_LOOKUP_INDEX}\` — ${i.status}`,
      `- Relation kind ${i.relationKind ?? 'unavailable'}. Valid ${i.valid ?? 'unavailable'}. Ready ${i.ready ?? 'unavailable'}. Live ${i.live ?? 'unavailable'}.`,
      `- Canonical definition matches — ${i.definitionMatches ?? 'unavailable'}`,
      `- Observed definition SHA-256 — ${i.observedDefinitionSha256 ?? 'unavailable'}`,
      `- QA-only history — ${report.qaHistory?.state ?? 'unavailable'}`,
      '', `Expected definition — \`${i.expectedDefinition}\``);
  }
  if (report.inventory) {
    lines.push('', '## Local migration inventory', '', '| Ledger | File | Canonical SHA-256 |', '| --- | --- | --- |');
    for (const kind of ['business', 'ocr'] as const) {
      lines.push(...report.inventory[kind].map(file => `| ${kind} | ${file.name} | ${file.checksum} |`));
    }
  }
  return lines.join('\n') + '\n';
}
