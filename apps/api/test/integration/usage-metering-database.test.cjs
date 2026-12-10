const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test, before, after, beforeEach, afterEach } = require('node:test');
const { Client } = require('pg');
const { loadConfiguration } = require('../../dist/config/backend.config');
const { postgresClientOptions } = require('../../dist/database/postgres.config');
const { Database } = require('../../dist/documents/database');

const config = loadConfiguration();
const skip = !config.postgres && 'DATABASE_URL is required for this explicit integration test';
const HEX = 'a'.repeat(64);
let client;
let ids;
const rows = async (sql, values) => (await client.query(sql, values)).rows;
const one = async (sql, values) => (await rows(sql, values))[0];

before(async () => {
  if (skip) return;
  // The fixture writes synthetic rows, so it must never reach a shared or remote database.
  assert.ok(['127.0.0.1', '[::1]', 'localhost'].includes(new URL(config.postgres.url).hostname),
    'Use a disposable loopback PostgreSQL server');
  const db = new Database();
  try { await db.migrate(); } finally { await db.onModuleDestroy(); }
  client = new Client(postgresClientOptions(config));
  client.on('error', () => {});
  await client.connect();
});
after(async () => { await client?.end(); });

// Every test gets its own fixture in a transaction that is rolled back, so no capture leaks between tests.
beforeEach(async () => {
  if (skip) return;
  await client.query('BEGIN');
  const [T1, F1, adminId, operatorId, D1, D2, R1, R2, L1, M1, M2, N1, N2] = Array.from({ length: 13 }, () => randomUUID());
  ids = { T1, F1, D1, D2, R1, M1 };
  const phone = '+62' + String(Math.floor(Math.random() * 1e9)).padStart(9, '1');
  await client.query("INSERT INTO auth.users(id, aud, role, email, created_at, updated_at) VALUES ($1, 'authenticated', 'authenticated', $2, now(), now())", [adminId, `synthetic-${adminId}@example.invalid`]);
  await client.query("INSERT INTO sobatnira.tenants(id, name) VALUES ($1, 'Usage')", [T1]);
  await client.query("INSERT INTO sobatnira.factories(id, tenant_id, name) VALUES ($1, $2, 'F1')", [F1, T1]);
  await client.query("INSERT INTO operator_contacts(id, factory_id, display_name, phone_e164) VALUES ($1, $2, 'Op', $3)", [operatorId, F1, phone]);
  for (const d of [D1, D2]) {
    await client.query("INSERT INTO source_documents(id, factory_id, document_type) VALUES ($1, $2, 'TRUCK_ARRIVAL_NOTE')", [d, F1]);
  }
  const photo = async (documentId, at, sizeBytes) => {
    const [message, media, submission] = [randomUUID(), randomUUID(), randomUUID()];
    await client.query("INSERT INTO whatsapp_inbound_messages(id, operator_id, provider_message_id, event, fingerprint) VALUES ($1::uuid, $2, $1::text, '{}', 'synthetic')", [message, operatorId]);
    await client.query("INSERT INTO media_assets(id, factory_id, object_key, mime_type, size_bytes, sha256) VALUES ($1::uuid, $2, $1::text, 'image/png', $3, 'synthetic')", [media, F1, sizeBytes]);
    await client.query('INSERT INTO document_submissions(id, document_id, inbound_message_id, media_asset_id, created_at) VALUES ($1, $2, $3, $4, $5)', [submission, documentId, message, media, at]);
    return submission;
  };
  const revision = async (documentId, submissionId, version) => {
    const id = randomUUID();
    await client.query('INSERT INTO document_revisions(id, document_id, submission_id, version) VALUES ($1, $2, $3, $4)', [id, documentId, submissionId, version]);
    return id;
  };
  const approve = (documentId, revisionId, at) => client.query(
    'INSERT INTO document_approvals(document_id, revision_id, user_id, approved_at) VALUES ($1, $2, $3, $4)', [documentId, revisionId, adminId, at]);
  const attempt = async (revisionId, status, envelope, errorCode, at) => {
    const job = randomUUID();
    await client.query('INSERT INTO document_jobs(id, revision_id, status) VALUES ($1, $2, $3)', [job, revisionId, status]);
    await client.query('INSERT INTO extraction_attempts(id, job_id, attempt, envelope, error_code, completed_at) VALUES ($1, $2, 1, $3, $4, $5)',
      [randomUUID(), job, envelope, errorCode, at]);
  };

  // D1: two photos, approved twice (r1 then r2); one attempt with a Gemini reread and token usage.
  await photo(D1, '2026-11-03T03:00Z', 500000000);
  const d1s = await photo(D1, '2026-11-03T03:05Z', 300000000);
  const d1r1 = await revision(D1, d1s, 1);
  const d1r2 = await revision(D1, d1s, 2);
  await approve(D1, d1r1, '2026-11-03T05:00Z');
  await approve(D1, d1r2, '2026-11-20T05:00Z');
  await attempt(d1r1, 'COMPLETED',
    { processing: { duration_ms: 900, reread_attempts: 2, token_usage: { total_tokens: 1500 } } }, null, '2026-11-03T03:10Z');
  // D2: approved on 2026-11-01 01:00 WIB (still October in UTC); its only attempt failed.
  const d2s = await photo(D2, '2026-10-31T17:30Z', 200000000);
  const d2r1 = await revision(D2, d2s, 1);
  await approve(D2, d2r1, '2026-10-31T18:00Z');
  await attempt(d2r1, 'FAILED', null, 'OCR_TIMEOUT', '2026-10-31T17:40Z');

  const report = (id, target, at) => client.query(`INSERT INTO sobatnira.report_exports(id, tenant_id, factory_id, requested_by,
    idempotency_key, input_hash, snapshot, delivery_target, created_at) VALUES ($1, $2, $3, $4, $5, 'synthetic', '{}', $6, $7)`,
  [id, T1, F1, adminId, randomUUID(), target, at]);
  await report(R1, 'synthetic-target', '2026-11-05T02:00Z');
  await report(R2, null, '2026-11-05T03:00Z');

  await client.query(`INSERT INTO sobatnira.whatsapp_links(id, tenant_id, factory_id, user_id, phone_digest, phone_sealed,
    code_digest, code_expires_at) VALUES ($1, $2, $3, $4, $5, 'synthetic', $5, now())`, [L1, T1, F1, adminId, HEX]);
  const message = (id, status, sentAt) => client.query(`INSERT INTO sobatnira.whatsapp_messages(id, tenant_id, factory_id, link_id,
    kind, text, status, sent_at) VALUES ($1, $2, $3, $4, 'NEWS', 'synthetic', $5, $6)`, [id, T1, F1, L1, status, sentAt]);
  await message(M1, 'SENT', '2026-11-06T02:00Z');
  await message(M2, 'QUEUED', null);

  // Notices carry no created_at column; available_at is their event time (see migration 050).
  const notice = (id, revisionId, status, at) => client.query(`INSERT INTO whatsapp_notices(id, revision_id, kind, status, available_at)
    VALUES ($1, $2, 'OCR_RESULT', $3, $4)`, [id, revisionId, status, at]);
  await notice(N1, d1r1, 'SENT', '2026-11-12T02:00Z');
  await notice(N2, d2r1, 'FAILED', '2026-11-12T03:00Z');
});
afterEach(async () => { if (!skip) await client.query('ROLLBACK'); });

test('capture records each kind once with Jakarta months', { skip }, async () => {
  const { F1, D1 } = ids;
  const inserted = await one(`SELECT sobatnira.platform_usage_capture(NULL) AS n`);
  assert.ok(inserted.n >= 9);
  const byKind = await rows(`SELECT kind, count(*)::int AS events, sum(quantity)::float AS qty
    FROM sobatnira.usage_events WHERE factory_id=$1 GROUP BY kind ORDER BY kind`, [F1]);
  assert.deepEqual(byKind, [
    { kind: 'AI_REPORT', events: 1, qty: 1 }, { kind: 'GEMINI_CALL', events: 1, qty: 2 },
    { kind: 'GEMINI_TOKENS', events: 1, qty: 1500 }, { kind: 'NOTE_APPROVED', events: 2, qty: 2 },
    { kind: 'OCR_PAGE', events: 1, qty: 1 }, { kind: 'PHOTO', events: 3, qty: 3 },
    { kind: 'STORAGE_GB_DAY', events: 1, qty: 1 }, { kind: 'WHATSAPP_MESSAGE', events: 2, qty: 2 },
  ]);
  const d1 = await one(`SELECT occurred_at FROM sobatnira.usage_events WHERE idempotency_key=$1`, [`note:${D1}`]);
  assert.equal(d1.occurred_at.toISOString(), '2026-11-03T05:00:00.000Z');
  const tenants = await rows('SELECT DISTINCT tenant_id FROM sobatnira.usage_events WHERE factory_id=$1', [F1]);
  assert.deepEqual(tenants, [{ tenant_id: ids.T1 }]);
});

test('capture and rollup are idempotent', { skip }, async () => {
  const { F1 } = ids;
  await one(`SELECT sobatnira.platform_usage_capture(NULL)`);
  assert.equal((await one(`SELECT sobatnira.platform_usage_capture(NULL) AS n`)).n, 0);
  assert.equal((await one(`SELECT sobatnira.platform_usage_capture(now() - interval '2 days') AS n`)).n, 0);
  await one(`SELECT sobatnira.platform_usage_rollup(NULL)`);
  await one(`SELECT sobatnira.platform_usage_rollup(NULL)`);
  const notes = await rows(`SELECT month::text, quantity::float FROM sobatnira.usage_monthly
    WHERE factory_id=$1 AND kind='NOTE_APPROVED'`, [F1]);
  assert.deepEqual(notes, [{ month: '2026-11-01', quantity: 2 }]); // D2 jatuh di November WIB
  // A partial rollup from a later month leaves November untouched.
  await one(`SELECT sobatnira.platform_usage_rollup('2026-12-01T00:00+07')`);
  const photos = await one(`SELECT quantity::float, events FROM sobatnira.usage_monthly
    WHERE factory_id=$1 AND kind='PHOTO' AND month='2026-11-01'`, [F1]);
  assert.deepEqual(photos, { quantity: 3, events: 3 }); // D2's photo at 2026-10-31T17:30Z is November 1 00:30 WIB
});

test('capture survives missing OCR tables', { skip }, async () => {
  const { R1, M1 } = ids;
  await client.query('SAVEPOINT absent');
  for (const t of ['document_approvals', 'document_submissions', 'extraction_attempts', 'whatsapp_notices', 'media_assets']) {
    await client.query(`ALTER TABLE public.${t} RENAME TO ${t}_absent`);
  }
  await one('SELECT sobatnira.platform_usage_capture(NULL) AS n');
  const keys = await rows('SELECT idempotency_key FROM sobatnira.usage_events WHERE idempotency_key = ANY($1) ORDER BY 1',
    [[`report:${R1}`, `wa:${M1}`]]);
  assert.deepEqual(keys.map((r) => r.idempotency_key), [`report:${R1}`, `wa:${M1}`]);
  await client.query('ROLLBACK TO SAVEPOINT absent');
});

test('runtime role can capture, anon cannot', { skip }, async () => {
  const privilege = async (role, fn) => (await one('SELECT has_function_privilege($1, $2, $3) a', [role, fn, 'EXECUTE'])).a;
  const fns = ['sobatnira.platform_usage_capture(timestamptz)', 'sobatnira.platform_usage_rollup(timestamptz)'];
  const app = (await one("SELECT to_regrole('sobatnira_app') IS NOT NULL AS e")).e;
  for (const fn of fns) {
    if (app) assert.equal(await privilege('sobatnira_app', fn), true, fn);
    assert.equal(await privilege('anon', fn), false, fn);
    assert.equal(await privilege('authenticated', fn), false, fn);
  }
  for (const table of ['usage_events', 'cost_rates', 'usage_monthly']) {
    const { a } = await one("SELECT has_table_privilege('anon', $1, 'SELECT') a", [`sobatnira.${table}`]);
    assert.equal(a, false, table);
  }
});
