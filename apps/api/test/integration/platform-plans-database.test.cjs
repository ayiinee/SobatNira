const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test, before, after, beforeEach, afterEach } = require('node:test');
const { Client } = require('pg');
const { loadConfiguration } = require('../../dist/config/backend.config');
const { postgresClientOptions } = require('../../dist/database/postgres.config');
const { Database } = require('../../dist/documents/database');
const { buildUsageFixture } = require('./usage-fixture.cjs');
const { PLATFORM_ERRORS } = require('../../dist/platform/platform-write');

const config = loadConfiguration();
const skip = !config.postgres && 'DATABASE_URL is required for this explicit integration test';
let client;
let adminId;
const rows = async (sql, values) => (await client.query(sql, values)).rows;
const call = async (fn, args) => (await rows(`SELECT sobatnira.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) AS j`, args))[0].j;
const write = (fn, args, key = randomUUID(), hash = 'h') => call(fn, [adminId, key, hash, ...args]);
const count = async (sql, values) => Number((await rows(sql, values))[0].n);
const audit = (action) => count('SELECT count(*) n FROM sobatnira.platform_audit_events WHERE action=$1', [action]);
const NOV = '2026-11-01';
const DEC = '2026-12-01';

// Plan with note quota 10, AI quota 5, overage Rp 1.000 per extra note; subscribed from before November.
const setup = async ({ noteQuota = 10, aiQuota = 5, starts = '2026-01-01' } = {}) => {
  const { tenantId } = await write('platform_create_tenant', ['Tenant Kuota', null]);
  const { factoryId } = await write('platform_create_factory', [tenantId, 'Pabrik Kuota', null]);
  const { planId } = await write('platform_save_plan', [null, `P${randomUUID().slice(0, 8).toUpperCase().replace(/-/g, '')}`, 'Paket Uji', noteQuota, aiQuota, 500000, 1000, true, null]);
  const sub = await write('platform_subscribe_factory', [factoryId, planId, 'ACTIVE', starts, null, null]);
  assert.equal(sub.ok, true);
  return { tenantId, factoryId, planId };
};
const used = (tenantId, factoryId, month, quantity) => client.query(
  "INSERT INTO sobatnira.usage_monthly(tenant_id, factory_id, month, kind, quantity, events, refreshed_at) VALUES ($1, $2, $3, 'NOTE_APPROVED', $4::numeric, $4::int, now())",
  [tenantId, factoryId, month, quantity]);
const alerts = (factoryId) => rows('SELECT kind, threshold, used, quota FROM sobatnira.quota_alerts WHERE factory_id=$1 ORDER BY kind, threshold', [factoryId]);
const quota = (tenantId, factoryId, month) => call('factory_quota', [tenantId, factoryId, month]);
const report = (tenantId, factoryId, target, at) => client.query(`INSERT INTO sobatnira.report_exports(tenant_id, factory_id, requested_by,
  idempotency_key, input_hash, snapshot, delivery_target, created_at) VALUES ($1, $2, $3, $4, 'synthetic', '{}', $5, $6)`,
[tenantId, factoryId, adminId, randomUUID(), target, at]);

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
  adminId = randomUUID();
  await client.query("INSERT INTO auth.users(id, aud, role, email, created_at, updated_at) VALUES ($1, 'authenticated', 'authenticated', $2, now(), now())", [adminId, `synthetic-${adminId}@example.invalid`]);
  await client.query('INSERT INTO sobatnira.platform_admins(user_id) VALUES ($1)', [adminId]);
});
afterEach(async () => { if (!skip) await client.query('ROLLBACK'); });

test('quota exactly reached: one 100 alert and one warning alert, no overage row', { skip }, async () => {
  const { tenantId, factoryId } = await setup();
  await used(tenantId, factoryId, NOV, 10);
  assert.equal(await call('platform_quota_evaluate', [NOV]), 2);
  assert.deepEqual(await alerts(factoryId), [
    { kind: 'NOTE', threshold: 80, used: 10, quota: 10 },
    { kind: 'NOTE', threshold: 100, used: 10, quota: 10 },
  ]);
  assert.equal(await count('SELECT count(*) n FROM sobatnira.overage_records WHERE factory_id=$1', [factoryId]), 0);
  const q = await quota(tenantId, factoryId, NOV);
  assert.equal(q.level, 'EXCEEDED');
  assert.equal(q.notesLevel, 'EXCEEDED');
  assert.equal(q.aiLevel, null);
  assert.equal(q.overageNotes, 0);
});

test('quota + 1: overage_notes 1 and amount = overage_note_price', { skip }, async () => {
  const { tenantId, factoryId } = await setup();
  await used(tenantId, factoryId, NOV, 11);
  await call('platform_quota_evaluate', [NOV]);
  const [o] = await rows('SELECT overage_notes, notes_used, note_quota, amount FROM sobatnira.overage_records WHERE factory_id=$1 AND period=$2', [factoryId, NOV]);
  assert.deepEqual([o.overage_notes, o.notes_used, o.note_quota, Number(o.amount)], [1, 11, 10, 1000]);
  assert.equal((await quota(tenantId, factoryId, NOV)).overageNotes, 1);
  await client.query("UPDATE sobatnira.usage_monthly SET quantity=13 WHERE factory_id=$1", [factoryId]);
  await call('platform_quota_evaluate', [NOV]);
  assert.equal(Number((await rows('SELECT amount FROM sobatnira.overage_records WHERE factory_id=$1', [factoryId]))[0].amount), 3000);
});

test('evaluate twice inserts no duplicate alerts', { skip }, async () => {
  const { tenantId, factoryId } = await setup();
  await used(tenantId, factoryId, NOV, 9);
  assert.equal(await call('platform_quota_evaluate', [NOV]), 1);
  assert.equal(await call('platform_quota_evaluate', [NOV]), 0);
  assert.equal((await alerts(factoryId)).length, 1);
  const w = await quota(tenantId, factoryId, NOV);
  assert.deepEqual([w.level, w.notesLevel, w.aiLevel], ['WARNING', 'WARNING', null]);
});

test('approval at 2026-11-30T18:00Z counts in period 2026-12-01', { skip }, async () => {
  const f = await buildUsageFixture(client);
  const { planId } = await write('platform_save_plan', [null, 'JKT', 'Jakarta', 10, 5, 0, 0, true, null]);
  await write('platform_subscribe_factory', [f.F1, planId, 'ACTIVE', '2026-01-01', null, null]);
  // The fixture's second note moves to 01:00 WIB on 1 December; the first stays approved on 3 November.
  await client.query("UPDATE document_approvals SET approved_at='2026-11-30T18:00Z' WHERE document_id IN (SELECT id FROM source_documents WHERE id <> $1 AND factory_id=$2)", [f.D1, f.F1]);
  await client.query('SELECT sobatnira.platform_usage_capture(NULL)');
  await client.query('SELECT sobatnira.platform_usage_rollup(NULL)');
  assert.equal((await quota(f.T1, f.F1, DEC)).notes.used, 1);
  assert.equal((await quota(f.T1, f.F1, NOV)).notes.used, 1);
});

test('factory without a running subscription has plan null, level null and no alerts', { skip }, async () => {
  const { tenantId } = await write('platform_create_tenant', ['Tenant Tanpa Paket', null]);
  const { factoryId } = await write('platform_create_factory', [tenantId, 'Pabrik Tanpa Paket', null]);
  await used(tenantId, factoryId, NOV, 500);
  await call('platform_quota_evaluate', [NOV]);
  assert.equal((await alerts(factoryId)).length, 0);
  assert.equal(await count('SELECT count(*) n FROM sobatnira.overage_records WHERE factory_id=$1', [factoryId]), 0);
  const q = await quota(tenantId, factoryId, NOV);
  assert.equal(q.plan, null);
  assert.equal(q.level, null);
  assert.deepEqual(q.notes, { used: 500, quota: null });
  const all = await call('platform_quota', [NOV]);
  assert.equal(all.items.find((i) => i.factoryId === factoryId).level, null);
  assert.equal(all.items.find((i) => i.factoryId === factoryId).tenantName, 'Tenant Tanpa Paket');
  // A subscription that ended before the month began does not count either.
  const { planId } = await write('platform_save_plan', [null, 'OLDPLAN', 'Lama', 10, 5, 0, 0, true, null]);
  await write('platform_subscribe_factory', [factoryId, planId, 'ACTIVE', '2026-01-01', '2026-02-28', null]);
  assert.equal((await quota(tenantId, factoryId, NOV)).plan, null);
});

test('ai_report_quota_left counts only report_exports with delivery_target this Jakarta month and is NULL without subscription', { skip }, async () => {
  const { tenantId } = await write('platform_create_tenant', ['Tenant AI', null]);
  const { factoryId } = await write('platform_create_factory', [tenantId, 'Pabrik AI', null]);
  assert.equal(await call('ai_report_quota_left', [tenantId, factoryId]), null);
  const { planId } = await write('platform_save_plan', [null, 'AIPLAN', 'AI', 10, 3, 0, 0, true, null]);
  await write('platform_subscribe_factory', [factoryId, planId, 'TRIAL', '2020-01-01', null, null]);
  assert.equal(await call('ai_report_quota_left', [tenantId, factoryId]), 3);
  await report(tenantId, factoryId, 'target', new Date());
  await report(tenantId, factoryId, null, new Date());
  await report(tenantId, factoryId, 'target', new Date(Date.now() - 40 * 864e5));
  assert.equal(await call('ai_report_quota_left', [tenantId, factoryId]), 2);
  for (let i = 0; i < 3; i += 1) await report(tenantId, factoryId, 'target', new Date());
  assert.equal(await call('ai_report_quota_left', [tenantId, factoryId]), 0);
});

test('subscribing again ends the previous subscription the day before', { skip }, async () => {
  const { factoryId } = await setup();
  const { planId } = await write('platform_save_plan', [null, 'NEXT', 'Berikutnya', 20, 10, 0, 0, true, null]);
  assert.equal((await write('platform_subscribe_factory', [factoryId, planId, 'ACTIVE', '2026-06-15', null, null])).ok, true);
  const subs = await rows("SELECT status, starts_on::text s, ends_on::text e FROM sobatnira.factory_subscriptions WHERE factory_id=$1 ORDER BY starts_on", [factoryId]);
  assert.deepEqual(subs, [{ status: 'ENDED', s: '2026-01-01', e: '2026-06-14' }, { status: 'ACTIVE', s: '2026-06-15', e: null }]);
  const off = (await write('platform_save_plan', [null, 'OFF', 'Mati', 1, 0, 0, 0, false, null])).planId;
  assert.equal((await write('platform_subscribe_factory', [factoryId, off, 'ACTIVE', '2026-07-01', null, null])).error, 'PLAN_INACTIVE');
  assert.equal((await write('platform_subscribe_factory', [factoryId, randomUUID(), 'ACTIVE', '2026-07-01', null, null])).error, 'PLAN_NOT_FOUND');
  assert.equal((await write('platform_subscribe_factory', [randomUUID(), planId, 'ACTIVE', '2026-07-01', null, null])).error, 'FACTORY_NOT_FOUND');
  assert.equal(await audit('SUBSCRIPTION_SET'), 2);
});

test('a plan switch keeps the old plan on its own dates (future switch, past month)', { skip }, async () => {
  const { tenantId, factoryId } = await setup();
  const { planId: b } = await write('platform_save_plan', [null, 'SWB', 'B', 50, 9, 0, 0, true, null]);
  const first = (await rows("SELECT to_char((now() AT TIME ZONE 'Asia/Jakarta')::date, 'YYYY-MM-01') d, to_char(((now() AT TIME ZONE 'Asia/Jakarta')::date + interval '1 month'), 'YYYY-MM-01') n"))[0];
  // Future-dated switch: this month still shows plan A.
  await write('platform_subscribe_factory', [factoryId, b, 'ACTIVE', first.n, null, null]);
  const q = await quota(tenantId, factoryId, first.d);
  assert.equal(q.plan.name, 'Paket Uji');
  assert.equal(q.notes.quota, 10);
  assert.equal(await call('ai_report_quota_left', [tenantId, factoryId]), 5);
  // Switch on the 1st of a month: November (previous month) still shows A, with its overage.
  await used(tenantId, factoryId, NOV, 12);
  await write('platform_subscribe_factory', [factoryId, b, 'ACTIVE', DEC, null, null]);
  assert.equal((await quota(tenantId, factoryId, NOV)).plan.name, 'Paket Uji');
  await call('platform_quota_evaluate', [NOV]);
  assert.equal(await count('SELECT overage_notes n FROM sobatnira.overage_records WHERE factory_id=$1 AND period=$2', [factoryId, NOV]), 2);
  assert.equal((await quota(tenantId, factoryId, DEC)).plan.name, 'B');
});

test('same-day correction and backdated switch: the newest subscription wins', { skip }, async () => {
  const { tenantId, factoryId } = await setup({ starts: '2026-01-01' });
  const { planId: b } = await write('platform_save_plan', [null, 'NEWB', 'B', 50, 9, 0, 0, true, null]);
  await write('platform_subscribe_factory', [factoryId, b, 'ACTIVE', '2026-01-01', null, null]);
  assert.equal((await quota(tenantId, factoryId, '2026-01-01')).plan.name, 'B');
});

test('invoice transitions: DRAFT→ISSUED→PAID ok; PAID→VOID is INVALID_TRANSITION; amount change after ISSUED is INVALID_TRANSITION', { skip }, async () => {
  const { factoryId } = await setup();
  const { invoiceId } = await write('platform_create_invoice', [factoryId, '2026-11-17', 500000, 'Nov', null]);
  assert.equal((await write('platform_update_invoice', [invoiceId, null, 600000, null, null, null])).ok, true);
  assert.equal((await write('platform_update_invoice', [invoiceId, 'ISSUED', null, null, null, null])).status, 'ISSUED');
  assert.equal((await write('platform_update_invoice', [invoiceId, null, 1, null, null, null])).error, 'INVALID_TRANSITION');
  assert.equal((await write('platform_update_invoice', [invoiceId, 'PAID', null, null, null, null])).status, 'PAID');
  assert.equal((await write('platform_update_invoice', [invoiceId, 'VOID', null, null, null, null])).error, 'INVALID_TRANSITION');
  const [inv] = await rows('SELECT amount, period::text p, issued_at, paid_at FROM sobatnira.invoices WHERE id=$1', [invoiceId]);
  assert.equal(Number(inv.amount), 600000);
  assert.equal(inv.p, NOV);
  assert.ok(inv.issued_at && inv.paid_at);
  assert.equal((await write('platform_update_invoice', [randomUUID(), 'ISSUED', null, null, null, null])).error, 'INVOICE_NOT_FOUND');
  assert.equal((await write('platform_create_invoice', [randomUUID(), NOV, 1, null, null])).error, 'FACTORY_NOT_FOUND');
  const { invoiceId: other } = await write('platform_create_invoice', [factoryId, NOV, 1, null, null]);
  assert.equal((await write('platform_update_invoice', [other, 'VOID', null, null, null, null])).ok, true);
  assert.equal((await write('platform_update_invoice', [other, 'ISSUED', null, null, null, null])).error, 'INVALID_TRANSITION');
  const list = await rows('SELECT number, status FROM sobatnira.platform_invoices($1, NULL)', [NOV]);
  assert.deepEqual(list.map((r) => r.status).sort(), ['PAID', 'VOID']);
  assert.equal(await audit('INVOICE_UPDATED'), 4);
  const metas = (await rows("SELECT metadata FROM sobatnira.platform_audit_events WHERE action='INVOICE_UPDATED' ORDER BY id")).map((r) => r.metadata);
  assert.deepEqual([metas[0].amountFrom, metas[0].amountTo], ['500000.00', '600000']);
  assert.equal(metas[1].amountFrom, undefined);
  assert.ok(metas[2].paidAt && metas[2].from === 'ISSUED' && metas[2].to === 'PAID');
});

test('invoice numbers are SN-YYYYMM-00001 style and unique', { skip }, async () => {
  const { factoryId } = await setup();
  const numbers = [];
  for (const period of [NOV, NOV, DEC]) numbers.push((await write('platform_create_invoice', [factoryId, period, 1, null, null])).number);
  assert.match(numbers[0], /^SN-202611-\d{5}$/);
  assert.match(numbers[2], /^SN-202612-\d{5}$/);
  assert.equal(new Set(numbers).size, 3);
});

test('set_setting rejects quota_warning_percent 100 and unknown keys with INVALID_SETTING', { skip }, async () => {
  for (const [key, value] of [['quota_warning_percent', 100], ['quota_warning_percent', 49], ['nope', 5], ['stuck_job_minutes', 'x'], ['stuck_job_minutes', 1.5], ['stuck_job_minutes', 241], ['photos_per_note_alarm', 0]]) {
    assert.equal((await write('platform_set_setting', [key, JSON.stringify(value), null])).error, 'INVALID_SETTING', `${key}=${value}`);
  }
  assert.equal(await audit('SETTING_SET'), 0);
  assert.equal((await write('platform_set_setting', ['quota_warning_percent', '90', 'naik'])).ok, true);
  const s = (await rows('SELECT * FROM sobatnira.platform_settings_list()')).find((r) => r.key === 'quota_warning_percent');
  assert.equal(s.value, 90);
  assert.match(s.updated_by_email, /^synthetic-/);
  const [e] = await rows("SELECT metadata FROM sobatnira.platform_audit_events WHERE action='SETTING_SET'");
  assert.deepEqual(e.metadata, { key: 'quota_warning_percent', from: 80, to: 90 });
});

test('every write writes one audit row and replays with the same key', { skip }, async () => {
  const { tenantId, factoryId, planId } = await setup();
  const calls = [
    ['platform_save_plan', [planId, 'RENAMED', 'Nama Baru', 11, 5, 1, 1, true, null], 'PLAN_UPDATED'],
    ['platform_subscribe_factory', [factoryId, planId, 'TRIAL', '2026-08-01', null, null], 'SUBSCRIPTION_SET'],
    ['platform_create_invoice', [factoryId, NOV, 5, null, null], 'INVOICE_CREATED'],
    ['platform_set_setting', ['stuck_job_minutes', '20', null], 'SETTING_SET'],
  ];
  for (const [fn, args, action] of calls) {
    const [key, hash] = [randomUUID(), `h-${fn}`];
    const before = await audit(action);
    const a = await write(fn, args, key, hash);
    const b = await write(fn, args, key, hash);
    assert.equal(a.ok, true, fn);
    assert.deepEqual(b, a, fn);
    assert.equal(await audit(action), before + 1, fn);
    assert.equal((await write(fn, args, key, 'other')).error, 'KEY_REUSED', fn);
  }
  const { invoiceId } = await write('platform_create_invoice', [factoryId, NOV, 5, null, null]);
  const key = randomUUID();
  await write('platform_update_invoice', [invoiceId, 'ISSUED', null, null, null, null], key, 'u');
  const replay = await write('platform_update_invoice', [invoiceId, 'ISSUED', null, null, null, null], key, 'u');
  assert.equal(replay.ok, true);
  assert.equal(await audit('INVOICE_UPDATED'), 1);
  assert.equal((await write('platform_save_plan', [null, 'RENAMED', 'Dobel', 1, 0, 0, 0, true, null])).error, 'CODE_TAKEN');
  assert.equal((await write('platform_save_plan', [randomUUID(), 'ZZ', 'x', 1, 0, 0, 0, true, null])).error, 'PLAN_NOT_FOUND');
  assert.equal(await audit('PLAN_CREATED'), 1);
  assert.ok((await rows('SELECT * FROM sobatnira.platform_plans()')).some((p) => p.code === 'RENAMED'));
  void tenantId;
});

test('anon and authenticated have no EXECUTE on any new function; every error code is mapped', { skip }, async () => {
  const names = ['platform_plans', 'platform_quota', 'factory_quota', 'ai_report_quota_left', 'platform_invoices', 'platform_settings_list',
    'platform_save_plan', 'platform_subscribe_factory', 'platform_create_invoice', 'platform_update_invoice', 'platform_set_setting',
    'platform_quota_evaluate', 'platform_quota_rows'];
  const fns = (await rows(`SELECT p.oid::regprocedure::text fn, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='sobatnira' AND p.proname = ANY($1)`, [names]));
  assert.equal(fns.length, names.length);
  const app = (await rows("SELECT to_regrole('sobatnira_app') IS NOT NULL AS e"))[0].e;
  for (const { fn } of fns) {
    const can = async (role) => (await rows('SELECT has_function_privilege($1, $2, $3) a', [role, fn, 'EXECUTE']))[0].a;
    assert.equal(await can('anon'), false, fn);
    assert.equal(await can('authenticated'), false, fn);
    if (app) assert.equal(await can('sobatnira_app'), !fn.includes('platform_quota_rows'), fn);
  }
  for (const code of ['PLAN_NOT_FOUND', 'PLAN_INACTIVE', 'CODE_TAKEN', 'INVOICE_NOT_FOUND', 'INVALID_TRANSITION', 'INVALID_SETTING', 'FACTORY_NOT_FOUND']) {
    assert.ok(PLATFORM_ERRORS[code], code);
  }
});
