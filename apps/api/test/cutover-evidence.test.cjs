const A = require('node:assert/strict');
const test = require('node:test');
const { createHash, generateKeyPairSync, randomUUID, sign } = require('node:crypto');
const { mkdtemp, rm, writeFile, mkdir } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { assessActivationEvidence, assessCutoverEvidence, parseCutoverTrust } = require('../dist/database/cutover-evidence');
const { verifyFixtureIdentity } = require('../dist/database/preflight');

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const current = 'sha256:' + 'a'.repeat(64), legacy = 'sha256:' + 'b'.repeat(64);
const binding = { target: 'fixture', environment: 'synthetic-local', cohort: 'synthetic-cohort', databaseFingerprint: 'c'.repeat(64) };
const inventoryKey = generateKeyPairSync('ed25519'), approvalKey = generateKeyPairSync('ed25519');
const publicBytes = key => key.export({ type: 'spki', format: 'der' }).toString('base64url');
const rawTrust = Buffer.from(JSON.stringify({ schemaVersion: 1, ...binding, currentVersion: current, legacyVersions: [legacy],
  applicationRoles: ['synthetic_runtime'], inventoryPublicKey: publicBytes(inventoryKey.publicKey),
  approvalPublicKey: publicBytes(approvalKey.publicKey) }));
const trust = parseCutoverTrust(rawTrust, sha(rawTrust), 'fixture', binding.databaseFingerprint);
const seal = (object, key) => {
  const bytes = Buffer.from(JSON.stringify(object));
  return { digest: sha(bytes), file: Buffer.from(JSON.stringify({ payload: bytes.toString('base64url'),
    signature: sign(null, bytes, key).toString('base64url') })) };
};
const now = Date.now(), checkedAt = now - 5000;
const inventory = seal({ schemaVersion: 1, ...binding, coverageComplete: true, checkedAt, legacyShutdownAt: checkedAt - 1000,
  processes: [{ id: 'current', version: current, protocol: 2, state: 'READY' }] }, inventoryKey.privateKey);
const approval = (fields = {}, version = 2) => seal({ schemaVersion: version, ...binding, inventorySha256: inventory.digest,
  decision: 'APPROVED', checkedAt: checkedAt + 1000,
  ...(version === 2 ? { approvalId: randomUUID(), artifact: current, trustSha256: sha(rawTrust) } : {}), ...fields },
approvalKey.privateKey).file;

test('the read-only preflight accepts version 1 and version 2 approvals', () => {
  A.equal(assessCutoverEvidence(trust, inventory.file, approval({}, 1), now).operationalApproval, 'PASS');
  A.equal(assessCutoverEvidence(trust, inventory.file, approval(), now).operationalApproval, 'PASS');
});

test('activation evidence carries the approval identity and expires with its oldest observation', () => {
  const signed = approval();
  const { activation } = assessActivationEvidence(trust, inventory.file, signed, now);
  A.equal(activation.artifact, current);
  A.equal(activation.trustSha256, sha(rawTrust));
  A.match(activation.approvalId, /^[0-9a-f-]{36}$/);
  A.equal(activation.expiresAt, checkedAt - 1000 + 15 * 60_000);
});

test('activation requires a version 2 approval bound to the artifact and trust policy', () => {
  const v1 = assessActivationEvidence(trust, inventory.file, approval({}, 1), now);
  A.equal(v1.activation, null);
  A.ok(v1.result.evidenceFindings.includes('ACTIVATION_APPROVAL_REQUIRED'));
  for (const fields of [{ artifact: legacy }, { trustSha256: 'f'.repeat(64) }, { approvalId: 'not-a-uuid' }, { cohort: 'other' }]) {
    const result = assessActivationEvidence(trust, inventory.file, approval(fields), now);
    A.equal(result.activation, null);
    A.equal(result.result.operationalApproval, 'BLOCKED');
  }
});

test('fixture identity requires a matching launcher descriptor before any query', async () => {
  const queries = [];
  const db = { query: async sql => { queries.push(sql); return { rows: [{ name: 'sobatnira_fixture_' + 'd'.repeat(32), port: 5440 }] }; } };
  const config = { port: 5440 };
  A.equal(await verifyFixtureIdentity(db, 'staging', config, {}), true);
  A.equal(await verifyFixtureIdentity(db, 'fixture', config, {}), false);
  const directory = await mkdtemp(join(tmpdir(), 'sobatnira-descriptor-'));
  try {
    const data = join(directory, 'data');
    await mkdir(data);
    const clusterName = 'sobatnira_fixture_' + 'd'.repeat(32);
    await writeFile(join(data, 'postmaster.pid'), '123\n' + data + '\n0\n5440\n');
    await writeFile(join(data, 'postmaster.opts'), `postgres "-c" "cluster_name=${clusterName}"`);
    const descriptor = join(directory, 'descriptor.json');
    await writeFile(descriptor, JSON.stringify({ schemaVersion: 1, port: 5440, clusterName, dataDirectory: data }));
    const env = { SOBATNIRA_PREFLIGHT_FIXTURE_DESCRIPTOR: descriptor };
    A.equal(await verifyFixtureIdentity(db, 'fixture', config, env), true);
    A.equal(await verifyFixtureIdentity(db, 'fixture', { port: 5441 }, env), false);
    await writeFile(join(data, 'postmaster.pid'), '123\n' + data + '\n0\n5441\n');
    A.equal(await verifyFixtureIdentity(db, 'fixture', config, env), false);
    A.deepEqual(queries.length, 1);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
