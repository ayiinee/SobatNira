// PR-05F7B: one-time cutover activation and fixture identity, against a launcher-owned disposable cluster.
// Run with TEST_DATABASE_URL (synthetic superuser on that cluster) and SOBATNIRA_PREFLIGHT_FIXTURE_DESCRIPTOR
// from tools/pr05f7b/fixture-cluster.cjs. Every key, approval and process identity here is synthetic.
const A = require('node:assert/strict');
const test = require('node:test');
const { spawn } = require('node:child_process');
const { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } = require('node:crypto');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { createConnection, createServer } = require('node:net');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { Client } = require('pg');
const { applyMigrations } = require('../../dist/database/migrations');
const { cutoverDatabaseFingerprint } = require('../../dist/database/cutover-evidence');
const { activationConnection } = require('../../dist/database/cutover-activate');

const origin = process.env.TEST_DATABASE_URL;
const descriptorPath = process.env.SOBATNIRA_PREFLIGHT_FIXTURE_DESCRIPTOR;
const ttl = 15 * 60_000;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const current = 'sha256:' + 'a'.repeat(64), legacy = 'sha256:' + 'b'.repeat(64);
const publicBytes = key => key.export({ type: 'spki', format: 'der' }).toString('base64url');
const seal = (object, key) => {
  const bytes = Buffer.from(JSON.stringify(object));
  return { digest: sha(bytes), file: JSON.stringify({ payload: bytes.toString('base64url'),
    signature: sign(null, bytes, key).toString('base64url') }) };
};

async function node(script, args, env) {
  const child = spawn(process.execPath, [resolve(__dirname, '../../dist/database', script), ...args],
    { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  const [code] = await once(child, 'close');
  return { code, stdout: stdout.trim() };
}

// A TCP forwarder stands in for a loopback port that reaches some other server.
async function forwarder(port) {
  const server = createServer(socket => {
    const upstream = createConnection({ host: '127.0.0.1', port });
    socket.pipe(upstream).pipe(socket);
    socket.on('error', () => upstream.destroy());
    upstream.on('error', () => socket.destroy());
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

test('PR-05F7B cutover activation authority', { skip: !origin || !descriptorPath }, async t => {
  const suffix = randomBytes(6).toString('hex');
  const database = 'sobatnira_preflight_f7b_' + suffix;
  const runner = 'cutover_runner_' + suffix, reader = 'preflight_reader_' + suffix;
  const admin = new Client({ connectionString: origin });
  const work = await mkdtemp(join(tmpdir(), 'sobatnira-f7b-'));
  await admin.connect();
  let db;
  try {
    await admin.query(`DO $$ BEGIN
      IF to_regrole('anon') IS NULL THEN CREATE ROLE anon NOLOGIN; END IF;
      IF to_regrole('authenticated') IS NULL THEN CREATE ROLE authenticated NOLOGIN; END IF;
      IF to_regrole('sobatnira_app') IS NULL THEN CREATE ROLE sobatnira_app NOLOGIN; END IF;
      IF to_regrole('sobatnira_cutover_authority') IS NULL THEN CREATE ROLE sobatnira_cutover_authority NOLOGIN; END IF;
    END $$`);
    await admin.query(`CREATE ROLE ${runner} LOGIN IN ROLE sobatnira_cutover_authority`);
    await admin.query(`CREATE ROLE ${reader} LOGIN`);
    await admin.query('CREATE DATABASE ' + database);
    const adminUrl = new URL(origin); adminUrl.pathname = '/' + database;
    db = new Client({ connectionString: adminUrl.href });
    await db.connect();
    await db.query('CREATE SCHEMA auth; CREATE TABLE auth.users (id uuid PRIMARY KEY, aud text, role text, email text, created_at timestamptz, updated_at timestamptz)');
    A.ok((await applyMigrations(db)).includes('040_cutover_activation_authority.sql'));

    const runnerUrl = new URL(adminUrl.href); runnerUrl.username = runner;
    const env = { ...process.env, SOBATNIRA_CUTOVER_AUTHORITY_DATABASE_URL: runnerUrl.href,
      SOBATNIRA_PREFLIGHT_FIXTURE_DESCRIPTOR: descriptorPath };
    const databaseFingerprint = cutoverDatabaseFingerprint('fixture', activationConnection('fixture', env));
    const rows = async () => (await db.query(
      'SELECT activation_id, approval_id, cohort, runner, state FROM sobatnira_control.cutover_activations ORDER BY consumed_at')).rows;

    let fileNo = 0;
    const file = async content => {
      const path = join(work, `evidence-${++fileNo}.json`);
      await writeFile(path, content, { flag: 'wx' });
      return path;
    };
    // One enrolled trust policy per cohort, with distinct inventory and approval signers.
    const cohortTrust = async (cohort, { enroll = true } = {}) => {
      const binding = { target: 'fixture', environment: 'synthetic-local', cohort, databaseFingerprint };
      const inventoryKey = generateKeyPairSync('ed25519'), approvalKey = generateKeyPairSync('ed25519');
      const raw = Buffer.from(JSON.stringify({ schemaVersion: 1, ...binding, currentVersion: current,
        legacyVersions: [legacy], applicationRoles: ['synthetic_runtime'],
        inventoryPublicKey: publicBytes(inventoryKey.publicKey), approvalPublicKey: publicBytes(approvalKey.publicKey) }));
      if (enroll) await db.query(`INSERT INTO sobatnira_control.cutover_trust_enrollments
        (trust_sha256, target, environment, cohort, database_fingerprint) VALUES ($1, 'fixture', 'synthetic-local', $2, $3)`,
      [sha(raw), cohort, databaseFingerprint]);
      return { binding, inventoryKey, approvalKey, raw, sha256: sha(raw), path: await file(raw) };
    };
    const evidence = async (trust, { checkedAt = Date.now() - 5000, approval = {}, version = 2 } = {}) => {
      const inventory = seal({ schemaVersion: 1, ...trust.binding, coverageComplete: true, checkedAt,
        legacyShutdownAt: checkedAt - 1000, processes: [
          { id: 'legacy-fixture', version: legacy, protocol: 1, state: 'STOPPED' },
          { id: 'current-fixture', version: current, protocol: 2, state: 'READY' }] }, trust.inventoryKey.privateKey);
      const fields = version === 2 ? { approvalId: randomUUID(), artifact: current, trustSha256: trust.sha256 } : {};
      const signed = seal({ schemaVersion: version, ...trust.binding, inventorySha256: inventory.digest,
        decision: 'APPROVED', checkedAt: checkedAt + 1000, ...fields, ...approval }, trust.approvalKey.privateKey);
      return { trust: trust.path, inventory: await file(inventory.file), approval: await file(signed.file) };
    };
    let reportNo = 0;
    const activate = async (action, { id = randomUUID(), by = 'deploy-runner-a', files = {}, environment = env } = {}) => {
      const json = join(work, `activation-${++reportNo}.json`);
      const args = [action, '--target', 'fixture', '--json', json, '--activation-id', id, '--runner', by];
      for (const kind of ['trust', 'inventory', 'approval']) if (files[kind]) args.push('--' + kind, files[kind]);
      const { code } = await node('cutover-activate.js', args, environment);
      const report = JSON.parse(await readFile(json, 'utf8'));
      A.ok(!JSON.stringify(report).includes('postgres://'));
      return { code, report, id };
    };

    await t.test('first approval activates once and cannot be reused', async () => {
      const files = await evidence(await cohortTrust('cohort-first'));
      const consumed = await activate('consume', { files });
      A.equal(consumed.code, 0);
      A.equal(consumed.report.outcome, 'CONSUMED');
      const confirmed = await activate('confirm', { id: consumed.id });
      A.equal(confirmed.code, 0);
      A.equal(confirmed.report.outcome, 'ACTIVATED');
      A.deepEqual((await rows()).map(row => row.state), ['ACTIVATED']);

      // Reusing the same approval in a new process is refused.
      const replay = await activate('consume', { files });
      A.equal(replay.code, 2);
      A.ok(replay.report.findings.includes('APPROVAL_CONSUMED'));
      const otherRunner = await activate('consume', { files, by: 'deploy-runner-b' });
      A.equal(otherRunner.code, 2);
      // Repeating the finished activation itself is idempotent and creates nothing new.
      const same = await activate('consume', { files, id: consumed.id });
      A.equal(same.code, 0);
      A.equal(same.report.outcome, 'ACTIVATED');
      A.equal((await rows()).length, 1);
    });

    await t.test('only one of two competing runners activates', async () => {
      const files = await evidence(await cohortTrust('cohort-race-same'));
      const results = await Promise.all([activate('consume', { files }), activate('consume', { files, by: 'deploy-runner-b' })]);
      A.deepEqual(results.map(result => result.code).sort(), [0, 2]);
      A.equal((await rows()).filter(row => row.cohort === 'cohort-race-same').length, 1);

      const trust = await cohortTrust('cohort-race-two');
      const [first, second] = [await evidence(trust), await evidence(trust)];
      const pair = await Promise.all([activate('consume', { files: first }), activate('consume', { files: second })]);
      A.deepEqual(pair.map(result => result.code).sort(), [0, 2]);
      A.ok(pair.find(result => result.code === 2).report.findings.includes('COHORT_BUSY'));
    });

    await t.test('an interrupted activation resumes safely or expires', async () => {
      const files = await evidence(await cohortTrust('cohort-crash'));
      const consumed = await activate('consume', { files });
      A.equal(consumed.report.outcome, 'CONSUMED');
      // The runner crashed before confirming. The same activation retries idempotently.
      const retry = await activate('consume', { files, id: consumed.id });
      A.equal(retry.code, 0);
      A.equal(retry.report.outcome, 'CONSUMED');
      const intruder = await activate('confirm', { id: consumed.id, by: 'deploy-runner-b' });
      A.equal(intruder.code, 2);
      A.ok(intruder.report.findings.includes('RUNNER_MISMATCH'));
      A.equal((await activate('confirm', { id: consumed.id })).code, 0);
      A.equal((await activate('confirm', { id: consumed.id })).report.outcome, 'ACTIVATED');

      const trust = await cohortTrust('cohort-expiry');
      // The oldest observation expires about four seconds from now.
      const late = await evidence(trust, { checkedAt: Date.now() - ttl + 5000 });
      const open = await activate('consume', { files: late });
      A.equal(open.report.outcome, 'CONSUMED');
      await delay(5000);
      const expired = await activate('confirm', { id: open.id });
      A.equal(expired.code, 2);
      A.ok(expired.report.findings.includes('ACTIVATION_EXPIRED'));
      A.equal((await rows()).find(row => row.activation_id === open.id).state, 'ABANDONED');
      A.equal((await activate('consume', { files: late, id: open.id })).code, 2);
      A.equal((await activate('consume', { files: await evidence(trust) })).code, 0);
    });

    await t.test('other targets, artifacts, policies and approval versions are refused', async () => {
      const trust = await cohortTrust('cohort-binding');
      const refused = async (files, finding) => {
        const result = await activate('consume', { files });
        A.equal(result.code, 2);
        if (finding) A.ok(result.report.findings.includes(finding), result.report.findings.join(','));
      };
      await refused(await evidence(trust, { approval: { artifact: legacy } }), 'ACTIVATION_EVIDENCE_REJECTED');
      await refused(await evidence(trust, { approval: { trustSha256: 'f'.repeat(64) } }), 'ACTIVATION_EVIDENCE_REJECTED');
      await refused(await evidence(trust, { approval: { cohort: 'another-cohort' } }), 'ACTIVATION_EVIDENCE_REJECTED');
      await refused(await evidence(trust, { approval: { databaseFingerprint: '0'.repeat(64) } }), 'ACTIVATION_EVIDENCE_REJECTED');
      await refused(await evidence(trust, { version: 1 }), 'ACTIVATION_APPROVAL_REQUIRED');
      // A self-generated policy for the same cohort was never enrolled by the deployment owner.
      await refused(await evidence(await cohortTrust('cohort-binding', { enroll: false })), 'TRUST_NOT_ENROLLED');
      await db.query("UPDATE sobatnira_control.cutover_trust_enrollments SET revoked_at = now() WHERE cohort = 'cohort-binding'");
      await refused(await evidence(trust), 'TRUST_NOT_ENROLLED');
      A.equal((await rows()).filter(row => row.cohort === 'cohort-binding').length, 0);
    });

    await t.test('preflight stays read-only and has no activation privilege', async () => {
      const { rows: [privileges] } = await db.query(`SELECT
        has_schema_privilege($1, 'sobatnira_control', 'USAGE') AS reader_schema,
        has_schema_privilege('sobatnira_app', 'sobatnira_control', 'USAGE') AS app_schema,
        has_function_privilege($1, 'sobatnira_control.cutover_consume(uuid,uuid,text,text,text,text,text,text,text,text,text,timestamptz)', 'EXECUTE') AS reader_consume,
        has_table_privilege($2, 'sobatnira_control.cutover_activations', 'SELECT,INSERT,UPDATE,DELETE') AS runner_table,
        has_table_privilege($2, 'sobatnira_control.cutover_trust_enrollments', 'INSERT,UPDATE,DELETE') AS runner_enroll,
        has_function_privilege($2, 'sobatnira_control.cutover_confirm(uuid,text)', 'EXECUTE') AS runner_confirm`, [reader, runner]);
      A.deepEqual(privileges, { reader_schema: false, app_schema: false, reader_consume: false,
        runner_table: false, runner_enroll: false, runner_confirm: true });

      const before = await rows();
      const preflightEnv = { ...process.env, SOBATNIRA_PREFLIGHT_DATABASE_URL: adminUrl.href,
        SOBATNIRA_PREFLIGHT_FIXTURE_DESCRIPTOR: descriptorPath };
      const out = join(work, 'cutover-preflight.json');
      const inspected = await node('cutover-preflight.js', ['--target', 'fixture', '--json', out], preflightEnv);
      A.equal(inspected.code, 2);
      const report = JSON.parse(await readFile(out, 'utf8'));
      A.equal(report.readOnly, true);
      A.ok(report.findings.includes('INDEPENDENT_INVENTORY_REQUIRED'));
      A.deepEqual(await rows(), before);

      const missing = new URL(adminUrl.href); missing.pathname = '/sobatnira_preflight_absent_' + suffix;
      const failed = await node('cutover-preflight.js', ['--target', 'fixture', '--json', join(work, 'absent.json')],
        { ...preflightEnv, SOBATNIRA_PREFLIGHT_DATABASE_URL: missing.href });
      A.equal(failed.code, 3);
    });

    await t.test('fixture identity rejects forwarded ports and foreign descriptors', async () => {
      const descriptor = JSON.parse(await readFile(descriptorPath, 'utf8'));
      const proxy = await forwarder(descriptor.port);
      try {
        const viaProxy = new URL(adminUrl.href); viaProxy.port = String(proxy.address().port);
        const cases = [
          ['no-descriptor', { SOBATNIRA_PREFLIGHT_DATABASE_URL: adminUrl.href, SOBATNIRA_PREFLIGHT_FIXTURE_DESCRIPTOR: '' }],
          ['forwarded', { SOBATNIRA_PREFLIGHT_DATABASE_URL: viaProxy.href }],
          ['forwarded-rewritten', { SOBATNIRA_PREFLIGHT_DATABASE_URL: viaProxy.href,
            SOBATNIRA_PREFLIGHT_FIXTURE_DESCRIPTOR: await file(JSON.stringify({ ...descriptor, port: proxy.address().port })) }],
          ['foreign-name', { SOBATNIRA_PREFLIGHT_DATABASE_URL: adminUrl.href,
            SOBATNIRA_PREFLIGHT_FIXTURE_DESCRIPTOR: await file(JSON.stringify({ ...descriptor,
              clusterName: 'sobatnira_fixture_' + randomBytes(16).toString('hex') })) }],
        ];
        for (const [name, overrides] of cases) {
          const out = join(work, `identity-${name}.json`);
          const result = await node('cutover-preflight.js', ['--target', 'fixture', '--json', out],
            { ...process.env, SOBATNIRA_PREFLIGHT_FIXTURE_DESCRIPTOR: descriptorPath, ...overrides });
          A.equal(result.code, 2, name);
          const report = JSON.parse(await readFile(out, 'utf8'));
          A.ok(report.findings.includes('FIXTURE_IDENTITY_UNVERIFIED'), name);
          A.equal(report.readOnly, false, name);
        }
        const forwardedActivation = await activate('confirm', { id: randomUUID(),
          environment: { ...env, SOBATNIRA_CUTOVER_AUTHORITY_DATABASE_URL: (() => {
            const url = new URL(runnerUrl.href); url.port = String(proxy.address().port); return url.href; })() } });
        A.equal(forwardedActivation.code, 2);
        A.ok(forwardedActivation.report.findings.includes('FIXTURE_IDENTITY_UNVERIFIED'));
      } finally { proxy.close(); }
    });
  } finally {
    await db?.end();
    await admin.query('DROP DATABASE IF EXISTS ' + database);
    await admin.query(`DROP ROLE IF EXISTS ${runner}`);
    await admin.query(`DROP ROLE IF EXISTS ${reader}`);
    await admin.end();
    await rm(work, { recursive: true, force: true });
  }
});
