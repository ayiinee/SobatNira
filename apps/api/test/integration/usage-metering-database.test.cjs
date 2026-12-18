const assert = require('node:assert/strict');
const { test, before, after, beforeEach, afterEach } = require('node:test');
const { Client } = require('pg');
const { loadConfiguration } = require('../../dist/config/backend.config');
const { postgresClientOptions } = require('../../dist/database/postgres.config');
const { Database } = require('../../dist/documents/database');
const { buildUsageFixture } = require('./usage-fixture.cjs');

const config = loadConfiguration();
const skip = !config.postgres && 'DATABASE_URL is required for this explicit integration test';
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
  ids = await buildUsageFixture(client);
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

test('Gemini calls take the larger of rereads and measured responses', { skip }, async () => {
  // Section vision reports one reread but makes one Gemini call per crop.
  await ids.attempt(ids.d1r2, 'COMPLETED', { processing: { reread_attempts: 1,
    token_usage: { total_tokens: 90, responses_measured: 3 } } }, null, '2026-11-04T03:00Z');
  await one('SELECT sobatnira.platform_usage_capture(NULL)');
  const calls = await rows(`SELECT quantity::float AS qty FROM sobatnira.usage_events
    WHERE factory_id=$1 AND kind='GEMINI_CALL' ORDER BY occurred_at`, [ids.F1]);
  assert.deepEqual(calls.map((r) => r.qty), [2, 3]);
});

test('a malformed envelope yields only its OCR page and never aborts the sweep', { skip }, async () => {
  await ids.attempt(ids.d1r2, 'COMPLETED', { processing: { reread_attempts: 'x',
    token_usage: { total_tokens: 'oops' } } }, null, '2026-11-04T04:00Z');
  const { n } = await one('SELECT sobatnira.platform_usage_capture(NULL) AS n');
  assert.ok(n >= 10);
  const bad = await rows(`SELECT e.kind FROM sobatnira.usage_events e JOIN public.extraction_attempts x
    ON e.source_ref->>'attemptId' = x.id::text WHERE x.completed_at='2026-11-04T04:00Z'`);
  assert.deepEqual(bad.map((r) => r.kind), ['OCR_PAGE']);
});

test('a re-sent notice counts as a new WhatsApp message', { skip }, async () => {
  await one('SELECT sobatnira.platform_usage_capture(NULL)');
  // The notice queue re-sends by reusing the row; only the provider receipt changes.
  await client.query(`UPDATE whatsapp_notices SET provider_message_id='synthetic-wamid-n1-resend' WHERE id=$1`, [ids.N1]);
  assert.equal((await one('SELECT sobatnira.platform_usage_capture(NULL) AS n')).n, 1);
  const keys = await rows(`SELECT idempotency_key FROM sobatnira.usage_events WHERE source_ref->>'noticeId'=$1 ORDER BY 1`, [ids.N1]);
  assert.deepEqual(keys.map((r) => r.idempotency_key),
    [`notice:${ids.N1}:synthetic-wamid-n1`, `notice:${ids.N1}:synthetic-wamid-n1-resend`]);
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
