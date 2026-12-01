const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { Client } = require('pg');
const { buildMigrationInventory, emptyPreflightReport, inspectMigrationPreflight } = require('../../dist/database/migration-preflight');
const { SNAPSHOT_LOOKUP_DEFINITION, SNAPSHOT_LOOKUP_MIGRATION, SNAPSHOT_LOOKUP_CHECKSUM } = require('../../dist/database/snapshot-lookup-index');

const exec = promisify(execFile);
const url = process.env.TEST_DATABASE_URL;
const qaRecord = { name: '023_production_snapshot_lot_lookup.sql',
  checksum: '4a4fb169cf96ae4287418a5ba425ad5525af17b4af09dbe1f8d3bd4d4f37d7da' };
const ledgerTables = { business: 'sobatnira._migrations', ocr: 'public.sobatnira_migrations' };

async function withFixture(admin, target, work) {
  const database = 'sobatnira_preflight_' + randomUUID().replaceAll('-', '');
  const connection = new URL(target);
  connection.pathname = '/' + database;
  await admin.query('CREATE DATABASE ' + database);
  const client = new Client({ connectionString: connection.href });
  try {
    await client.connect();
    return await work(client, database, connection.href);
  } finally {
    await client.end();
    await admin.query('DROP DATABASE ' + database);
  }
}

// This fixture uses catalog DDL and synthetic ledger rows. It never calls a migration runner.
async function catalog(client) {
  await client.query('CREATE SCHEMA sobatnira');
  await client.query(`CREATE TABLE sobatnira.production_calculation_snapshots (
    tenant_id uuid, factory_id uuid, is_synthetic boolean, lot_id uuid, approved_at timestamptz, id uuid)`);
}

async function loadLedger(client, kind, files) {
  const table = ledgerTables[kind];
  await client.query('CREATE TABLE ' + table + '(name text, checksum text, applied_at timestamptz DEFAULT now())');
  await client.query('INSERT INTO ' + table + '(name,checksum) ' +
    'SELECT name,checksum FROM jsonb_to_recordset($1::jsonb) AS v(name text,checksum text)', [JSON.stringify(files)]);
}

const findings = report => report.findings.map(({ code }) => code);

test('read-only preflight inspects disposable PostgreSQL catalogs', { skip: !url, timeout: 90_000 }, async t => {
  const target = new URL(url);
  assert.ok(['127.0.0.1','[::1]','localhost'].includes(target.hostname));
  assert.equal(target.search, '');
  const admin = new Client({ connectionString: target.href });
  await admin.connect();
  t.after(() => admin.end());
  const { rows: [server] } = await admin.query('SELECT host(inet_server_addr()) AS host');
  assert.ok(['127.0.0.1', '::1'].includes(server.host));
  const inventory = await buildMigrationInventory();
  const before024 = inventory.business.filter(({ name }) => name < '023_');
  const inspect = (client, db) => inspectMigrationPreflight(client, db, emptyPreflightReport('fixture'), inventory);
  const fixture = fn => withFixture(admin, target, fn);
  const ledgers = async (client, business = inventory.business, ocr = inventory.ocr) => {
    await loadLedger(client, 'business', business);
    await loadLedger(client, 'ocr', ocr);
  };

  await t.test('fresh release fixture with 024 recorded is PASS', () =>
    fixture(async (client, db) => {
      await catalog(client);
      await client.query(SNAPSHOT_LOOKUP_DEFINITION);
      await ledgers(client);
      const report = await inspect(client, db);
      assert.equal(report.status, 'PASS');
      assert.equal(report.index.status, 'MATCH');
      assert.deepEqual([report.index.relationKind, report.index.valid, report.index.ready, report.index.live], ['i', true, true, true]);
      assert.equal(report.ledgers.business.recorded.find(m => m.name === SNAPSHOT_LOOKUP_MIGRATION).checksum, SNAPSHOT_LOOKUP_CHECKSUM);
      assert.deepEqual(report.ledgers.business.pending, []);
      assert.deepEqual(report.ledgers.ocr.pending, []);
    }));

  await t.test('verified QA history and the existing compatible index are WARN', () =>
    fixture(async (client, db) => {
      await catalog(client);
      await client.query(SNAPSHOT_LOOKUP_DEFINITION);
      await ledgers(client, [...before024, qaRecord]);
      const report = await inspect(client, db);
      assert.equal(report.status, 'WARN');
      assert.equal(report.qaHistory.state, 'VERIFIED');
      assert.equal(report.ledgers.business.recorded.length, 27);
      assert.equal(report.ledgers.business.pending.length, inventory.business.length - (before024.length));
      assert.ok(report.ledgers.business.pending.includes(SNAPSHOT_LOOKUP_MIGRATION));
      assert.deepEqual(report.ledgers.business.unexpected, []);
      assert.ok(findings(report).includes('snapshot_index_adoptable'));
    }));

  await t.test('missing index is safe to create only before an index migration was recorded', async () => {
    for (const applied of [false, true]) await fixture(async (client, db) => {
      await catalog(client);
      await ledgers(client, applied ? inventory.business : before024);
      const report = await inspect(client, db);
      assert.equal(report.index.status, 'ABSENT');
      assert.equal(report.status, applied ? 'BLOCKED' : 'WARN');
      assert.equal(findings(report).includes('snapshot_index_missing'), applied);
    });
  });

  await t.test('conflicting key order and same-name non-index relation are BLOCKED', async () => {
    for (const definition of [SNAPSHOT_LOOKUP_DEFINITION.replace('approved_at DESC', 'approved_at ASC'),
      'CREATE TABLE sobatnira.production_snapshots_lot_latest_idx (marker integer)']) {
      await fixture(async (client, db) => {
        await catalog(client);
        await client.query(definition);
        await ledgers(client, before024);
        const report = await inspect(client, db);
        assert.equal(report.status, 'BLOCKED');
        assert.equal(report.index.status, 'CONFLICT');
        assert.equal(report.index.definitionMatches, false);
        assert.ok(findings(report).includes('snapshot_index_conflict'));
      });
    }
  });

  await t.test('real invalid index left by a failed concurrent build is BLOCKED', () =>
    fixture(async (client, db) => {
      await catalog(client);
      await client.query('INSERT INTO sobatnira.production_calculation_snapshots(id) VALUES ($1),($1)', [randomUUID()]);
      await assert.rejects(client.query(`CREATE UNIQUE INDEX CONCURRENTLY production_snapshots_lot_latest_idx
        ON sobatnira.production_calculation_snapshots (id)`), { code: '23505' });
      await ledgers(client, before024);
      const report = await inspect(client, db);
      assert.equal(report.status, 'BLOCKED');
      assert.equal(report.index.relationKind, 'i');
      assert.equal(report.index.valid, false);
      assert.equal(report.index.status, 'UNUSABLE');
      assert.ok(findings(report).includes('snapshot_index_unusable'));
    }));

  await t.test('absent migration ledgers are BLOCKED and include full pending inventories', () =>
    fixture(async (client, db) => {
      const report = await inspect(client, db);
      assert.equal(report.status, 'BLOCKED');
      assert.deepEqual(findings(report), ['business_ledger_missing', 'ocr_ledger_missing']);
      assert.equal(report.ledgers.business.pending.length, inventory.business.length);
      assert.equal(report.ledgers.ocr.pending.length, inventory.ocr.length);
    }));

  await t.test('OCR ledger independence and duplicates, gaps, unexpected files, checksum mismatches', () =>
    fixture(async (client, db) => {
      await catalog(client);
      await client.query(SNAPSHOT_LOOKUP_DEFINITION);
      const [first, omitted, ...rest] = inventory.ocr;
      await ledgers(client, inventory.business, [{ ...first, checksum: 'f'.repeat(64) }, first, ...rest,
        { name: '999_unexpected.sql', checksum: 'a'.repeat(64) }]);
      const report = await inspect(client, db);
      assert.equal(report.status, 'BLOCKED');
      assert.deepEqual(report.ledgers.ocr.missingBeforeApplied, [omitted.name]);
      assert.deepEqual(report.ledgers.ocr.duplicates, [first.name]);
      assert.deepEqual(report.ledgers.ocr.unexpected, ['999_unexpected.sql']);
      assert.deepEqual(report.ledgers.ocr.checksumMismatches, [{ name: first.name, expected: first.checksum, actual: 'f'.repeat(64) }]);
      assert.deepEqual(report.ledgers.business.checksumMismatches, []);
      assert.equal(report.index.status, 'MATCH');
    }));

  await t.test('legacy OCR missing checksum column and QA checksum mismatch are BLOCKED', () =>
    fixture(async (client, db) => {
      await catalog(client);
      await client.query(SNAPSHOT_LOOKUP_DEFINITION);
      await loadLedger(client, 'business', [...before024, { ...qaRecord, checksum: 'a'.repeat(64) }]);
      await client.query('CREATE TABLE public.sobatnira_migrations (name text)');
      await client.query('INSERT INTO public.sobatnira_migrations(name) VALUES ($1)', [inventory.ocr[0].name]);
      const report = await inspect(client, db);
      assert.equal(report.status, 'BLOCKED');
      assert.equal(report.qaHistory.state, 'MISMATCH');
      assert.equal(report.ledgers.ocr.state, 'incompatible');
      assert.ok(findings(report).includes('ocr_ledger_checksum_column'));
    }));

  await t.test('PostgreSQL rejects fixture write probe and inspection leaves ledger rows intact', () =>
    fixture(async (client, db) => {
      await catalog(client);
      await client.query(SNAPSHOT_LOOKUP_DEFINITION);
      await ledgers(client);
      const rows = async () => (await client.query('SELECT * FROM sobatnira._migrations ORDER BY name')).rows;
      const before = await rows();
      const statements = [];
      const observed = { async query(sql, params) {
        statements.push(sql);
        const result = await client.query(sql, params);
        if (sql.includes('transaction_read_only')) {
          await client.query('SAVEPOINT read_only_probe');
          try {
            await assert.rejects(client.query('CREATE TABLE public.preflight_write_probe (id integer)'), { code: '25006' });
          } finally {
            await client.query('ROLLBACK TO SAVEPOINT read_only_probe');
          }
        }
        return result;
      } };
      const report = await inspect(observed, db);
      assert.equal(report.status, 'PASS');
      assert.equal(report.database.readOnly, true);
      assert.equal(statements[0], 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      assert.equal(statements.at(-1), 'ROLLBACK');
      assert.ok(statements.slice(1, -1).every(sql => sql.trimStart().startsWith('SELECT')));
      assert.deepEqual(await rows(), before);
      assert.equal((await client.query("SELECT to_regclass('public.preflight_write_probe') AS object")).rows[0].object, null);
    }));

  await t.test('CLI emits JSON and Markdown, correct exit codes, and redacted failure details', () =>
    fixture(async (client, db, connection) => {
      await catalog(client);
      await client.query(SNAPSHOT_LOOKUP_DEFINITION);
      await ledgers(client, [...before024, qaRecord]);
      const directory = await mkdtemp(join(tmpdir(), 'sobatnira-preflight-cli-'));
      try {
        async function cli(name, uri, exitCode) {
          const json = join(directory, name + '.json'), md = join(directory, name + '.md');
          await assert.rejects(exec(process.execPath, [join(__dirname, '../../dist/database/preflight.js'),
            '--target', 'fixture', '--json', json, '--markdown', md],
          { env: { ...process.env, SOBATNIRA_PREFLIGHT_DATABASE_URL: uri } }), error =>
            error.code === exitCode && !/sensitive_probe|postgres:\/\//.test(error.stdout + error.stderr));
          const markdown = await readFile(md, 'utf8');
          const jsonText = await readFile(json, 'utf8');
          assert.doesNotMatch(markdown + jsonText, /sensitive_probe|postgres:\/\//);
          return { report: JSON.parse(jsonText), markdown };
        }
        if (process.env.SOBATNIRA_PREFLIGHT_FIXTURE_DESCRIPTOR) {
          const good = await cli('qa', connection, 1);
          assert.equal(good.report.status, 'WARN');
          assert.match(good.markdown, /Result.*WARN/);
        } else {
          // Without a launcher-owned cluster (e.g. a CI service container) the fixture is refused before inspection.
          const unverified = await cli('qa', connection, 2);
          assert.deepEqual(findings(unverified.report), ['fixture_identity']);
        }
        const bad = new URL(connection);
        bad.username = 'sensitive_probe'; bad.password = 'sensitive_probe';
        const failed = await cli('failed', bad.href, 3);
        assert.equal(failed.report.status, 'FAIL');
        assert.deepEqual(findings(failed.report), ['inspection_failed']);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    }));
});
