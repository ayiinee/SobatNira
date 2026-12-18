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
const json = async (sql, values) => (await rows(sql, values))[0].j;
const setRate = (kind, cost, date) => client.query(`SELECT sobatnira.platform_set_cost_rate($1, $2, $3, $4, 'tes')`,
  [ids.adminId, kind, cost, date]);

before(async () => {
  if (skip) return;
  assert.ok(['127.0.0.1', '[::1]', 'localhost'].includes(new URL(config.postgres.url).hostname),
    'Use a disposable loopback PostgreSQL server');
  const db = new Database();
  try { await db.migrate(); } finally { await db.onModuleDestroy(); }
  client = new Client(postgresClientOptions(config));
  client.on('error', () => {});
  await client.connect();
});
after(async () => { await client?.end(); });

beforeEach(async () => {
  if (skip) return;
  await client.query('BEGIN');
  ids = await buildUsageFixture(client);
  await client.query('INSERT INTO sobatnira.platform_admins(user_id) VALUES ($1)', [ids.adminId]);
  await client.query('SELECT sobatnira.platform_usage_capture(NULL)');
  await client.query('SELECT sobatnira.platform_usage_rollup(NULL)');
  await setRate('PHOTO', 100, '2026-11-01');
  await setRate('GEMINI_TOKENS', 0.002, '2026-11-01');
  await setRate('WHATSAPP_MESSAGE', 50, '2026-11-10');
});
afterEach(async () => { if (!skip) await client.query('ROLLBACK'); });

test('costs apply the rate effective on each event date', { skip }, async () => {
  const c = await json(`SELECT sobatnira.platform_costs($1, '2026-11-01') AS j`, [ids.T1]);
  const f1 = c.items.find((i) => i.factoryId === ids.F1);
  assert.equal(f1.approvedNotes, 2);
  assert.equal(Number(f1.variableCost), 353); // 3x100 + 1500x0.002 + N1 50; M1 (6 Nov) belum bertarif
  assert.equal(Number(f1.costPerNote), 176.5);
  assert.deepEqual(f1.missingRates.sort(), ['GEMINI_CALL', 'OCR_PAGE', 'WHATSAPP_MESSAGE']);
  assert.equal(f1.byKind.find((k) => k.kind === 'OCR_PAGE').cost, null);
  assert.ok(f1.byKind.every((k) => !['NOTE_APPROVED', 'AI_REPORT'].includes(k.kind)));
  assert.equal(Number(c.totals.variableCost), 353);
  assert.equal(c.totals.approvedNotes, 2);
});

test('usage reads the monthly rollup with a six-month trend', { skip }, async () => {
  const u = await json(`SELECT sobatnira.platform_usage($1, '2026-11-01') AS j`, [ids.F1]);
  assert.equal(u.items.find((i) => i.kind === 'NOTE_APPROVED').quantity, 2);
  assert.equal(u.trend.filter((t) => t.month === '2026-11' && t.kind === 'PHOTO')[0].quantity, 3);
  assert.ok(u.trend.every((t) => t.month >= '2026-06' && t.month <= '2026-11'));
  // capturedAt is the last rollup of any factory, so a factory with no usage still sees the sweep time.
  const [{ at }] = await rows(`SELECT to_jsonb(max(refreshed_at)) #>> '{}' AS at FROM sobatnira.usage_monthly`);
  assert.equal(u.capturedAt, at);
  const other = await json(`SELECT sobatnira.platform_usage(gen_random_uuid(), '2024-01-01') AS j`);
  assert.equal(other.capturedAt, at);
});

test('rates keep history and audit every change', { skip }, async () => {
  for (const [kind, code] of [['PHOTO', '23505'], ['NOTE_APPROVED', '23514']]) {
    await client.query('SAVEPOINT s');
    await assert.rejects(setRate(kind, kind === 'PHOTO' ? 120 : 1, '2026-11-01'), { code });
    await client.query('ROLLBACK TO SAVEPOINT s');
  }
  const audit = await rows(`SELECT reason, metadata FROM sobatnira.platform_audit_events WHERE action='COST_RATE_SET'`);
  assert.equal(audit.length, 3);
  const photo = await rows(`SELECT unit_cost::float, current FROM sobatnira.platform_cost_rates() WHERE kind='PHOTO'`);
  assert.deepEqual(photo, [{ unit_cost: 100, current: true }]);
});

test('a month without data is empty, not a division error', { skip }, async () => {
  const c = await json(`SELECT sobatnira.platform_costs(NULL, '2026-01-01') AS j`);
  assert.deepEqual(c.items, []);
  assert.equal(c.totals.approvedNotes, 0);
  assert.equal(c.totals.costPerNote, null);
});

test('runtime role can call the cost functions, anon cannot', { skip }, async () => {
  const fns = ['sobatnira.platform_usage(uuid,date)', 'sobatnira.platform_costs(uuid,date)', 'sobatnira.platform_cost_rates()',
    'sobatnira.platform_set_cost_rate(uuid,text,numeric,date,text)'];
  const app = (await rows("SELECT to_regrole('sobatnira_app') IS NOT NULL AS e"))[0].e;
  for (const fn of fns) {
    const can = async (role) => (await rows('SELECT has_function_privilege($1, $2, $3) a', [role, fn, 'EXECUTE']))[0].a;
    if (app) assert.equal(await can('sobatnira_app'), true, fn);
    assert.equal(await can('anon'), false, fn);
    assert.equal(await can('authenticated'), false, fn);
  }
});
