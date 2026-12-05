import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { Client, type ClientConfig } from 'pg';
import { preflightConnection, verifyFixtureIdentity } from './preflight';
import type { PreflightTarget } from './migration-preflight';
import { assessActivationEvidence, cutoverDatabaseFingerprint, parseCutoverTrust, readCutoverFile } from './cutover-evidence';

/*
 * Activation authority for a controlled cutover.
 *
 * The read-only cutover preflight reports readiness and may be repeated freely. This command is the
 * single place that turns one signed inventory and approval into an activation record:
 *
 *   consume  verifies the evidence, then records the approval as CONSUMED. The trust policy must be
 *            enrolled in sobatnira_control by the deployment owner. A second use of the same approval,
 *            or a second open activation for the same cohort, is refused.
 *   confirm  marks the activation ACTIVATED after the deployment started the cohort.
 *
 * Retrying either step with the same activation ID and runner is idempotent. A consumed approval that
 * is not confirmed before it expires is abandoned and a new approval is required.
 */

const label = /^[a-z0-9][a-z0-9_.:-]{0,79}$/i;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const accepted = new Set(['CONSUMED', 'ACTIVATED']);

type Action = 'consume' | 'confirm';
type Status = 'PASS' | 'BLOCKED' | 'FAIL';
export type ActivationReport = {
  schemaVersion: 1; action: Action; target: PreflightTarget; checkedAt: string; status: Status;
  outcome: string | null; activationId: string; runner: string;
  environment: string | null; cohort: string | null; artifact: string | null;
  approvalSha256: string | null; inventorySha256: string | null; findings: string[];
};

export function activationConnection(target: PreflightTarget, env: NodeJS.ProcessEnv): ClientConfig | undefined {
  const config = preflightConnection(target, env, 'SOBATNIRA_CUTOVER_AUTHORITY_DATABASE_URL');
  // Same target allowlist as the preflight, but this session records the activation.
  return config && { ...config, application_name: 'sobatnira-cutover-activate', options: '-c search_path=pg_catalog' };
}

async function run(action: Action, target: PreflightTarget, values: Record<string, string | undefined>,
  env: NodeJS.ProcessEnv, report: ActivationReport) {
  const config = activationConnection(target, env);
  if (!config?.database) { report.findings.push('TARGET_CONFIGURATION'); return; }

  let call: { sql: string; values: unknown[] };
  if (action === 'consume') {
    let activation;
    try {
      const raw = await readCutoverFile(values.trust);
      const inventory = await readCutoverFile(values.inventory);
      const approval = await readCutoverFile(values.approval);
      if (!raw || !inventory || !approval) { report.findings.push('EVIDENCE_REQUIRED'); return; }
      // The local digest only identifies the file. Whether it is trusted is decided by the enrollment.
      const pin = createHash('sha256').update(raw).digest('hex');
      const trust = parseCutoverTrust(raw, pin, target, cutoverDatabaseFingerprint(target, config));
      const assessed = assessActivationEvidence(trust, inventory, approval);
      report.findings.push(...assessed.result.evidenceFindings);
      activation = assessed.activation;
    } catch {
      report.findings.push('EVIDENCE_OR_TRUST_UNVERIFIABLE');
      return;
    }
    if (!activation) { report.findings.push('ACTIVATION_EVIDENCE_REJECTED'); return; }
    Object.assign(report, { environment: activation.environment, cohort: activation.cohort, artifact: activation.artifact,
      approvalSha256: activation.approvalSha256, inventorySha256: activation.inventorySha256 });
    call = {
      sql: 'SELECT sobatnira_control.cutover_consume($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) AS outcome',
      values: [report.activationId, activation.approvalId, activation.approvalSha256, activation.inventorySha256,
        activation.trustSha256, activation.target, activation.environment, activation.cohort,
        activation.databaseFingerprint, activation.artifact, report.runner, new Date(activation.expiresAt).toISOString()],
    };
  } else {
    call = { sql: 'SELECT sobatnira_control.cutover_confirm($1,$2) AS outcome', values: [report.activationId, report.runner] };
  }

  const client = new Client(config);
  client.on('error', () => {});
  try {
    await client.connect();
    if (!await verifyFixtureIdentity(client, target, config, env)) { report.findings.push('FIXTURE_IDENTITY_UNVERIFIED'); return; }
    const { rows: [row] } = await client.query<{ outcome: string }>(call.sql, call.values);
    report.outcome = row.outcome;
    if (accepted.has(row.outcome) && (action === 'consume' || row.outcome === 'ACTIVATED')) report.status = 'PASS';
    else report.findings.push(row.outcome);
  } catch {
    report.status = 'FAIL';
    report.findings.push('ACTIVATION_AUTHORITY_UNAVAILABLE');
  } finally { await client.end(); }
}

async function main() {
  const usage = 'Usage: cutover-activate consume|confirm --target fixture|staging --json <new-file> ' +
    '--activation-id <uuid> --runner <label> [--trust <file> --inventory <file> --approval <file>]';
  let parsed;
  try {
    parsed = parseArgs({ allowPositionals: true, options: { target: { type: 'string' }, json: { type: 'string' },
      'activation-id': { type: 'string' }, runner: { type: 'string' }, trust: { type: 'string' },
      inventory: { type: 'string' }, approval: { type: 'string' } } });
  } catch { console.error(usage); return 2; }
  const { values, positionals } = parsed;
  const [action] = positionals;
  const target = values.target;
  const activationId = values['activation-id']?.toLowerCase();
  if (positionals.length !== 1 || (action !== 'consume' && action !== 'confirm') ||
      (target !== 'fixture' && target !== 'staging') || !values.json ||
      !activationId || !uuid.test(activationId) || !values.runner || !label.test(values.runner)) {
    console.error(usage);
    return 2;
  }
  const report: ActivationReport = { schemaVersion: 1, action, target, checkedAt: new Date().toISOString(),
    status: 'BLOCKED', outcome: null, activationId, runner: values.runner, environment: null, cohort: null,
    artifact: null, approvalSha256: null, inventorySha256: null, findings: [] };
  await run(action, target, values, process.env, report);
  await writeFile(values.json, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  console.log(report.status);
  return { PASS: 0, BLOCKED: 2, FAIL: 3 }[report.status];
}

if (require.main === module) void main().then(code => { process.exitCode = code; }).catch(() => {
  console.error('Cutover activation could not complete.');
  process.exitCode = 3;
});
