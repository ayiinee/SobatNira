const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test, before, after, beforeEach, afterEach } = require('node:test');
const { Client } = require('pg');
const { loadConfiguration } = require('../../dist/config/backend.config');
const { postgresClientOptions } = require('../../dist/database/postgres.config');
const { Database } = require('../../dist/documents/database');

const config = loadConfiguration();
const skip = !config.postgres && 'DATABASE_URL is required for this explicit integration test';
let client;
let adminId;
let planA;
let planB;
const rows = async (sql, values) => (await client.query(sql, values)).rows;
const one = async (sql, values) => (await rows(sql, values))[0];
const revenue = async (from, to) => (await one('SELECT sobatnira.platform_revenue($1, $2) j', [from, to])).j;
const month = (r, m) => r.months.find((x) => x.month === m);

const tenant = async (name, active = true) => (await one(
  'INSERT INTO sobatnira.tenants(name, is_active) VALUES ($1, $2) RETURNING id', [name, active])).id;
const factory = async (tenantId, active = true) => (await one(
  'INSERT INTO sobatnira.factories(tenant_id, name, is_active) VALUES ($1, $2, $3) RETURNING id',
  [tenantId, `Pabrik ${randomUUID().slice(0, 8)}`, active])).id;
const plan = async (code, price) => (await one(`INSERT INTO sobatnira.plans(code, name, note_quota, ai_report_quota,
  monthly_price, overage_note_price) VALUES ($1, $1, 100, 5, $2, 0) RETURNING id`, [code, price])).id;
const subscribe = (tenantId, factoryId, planId, status, starts, ends = null) => client.query(`INSERT INTO
  sobatnira.factory_subscriptions(tenant_id, factory_id, plan_id, status, starts_on, ends_on, created_by)
  VALUES ($1, $2, $3, $4, $5, $6, $7)`, [tenantId, factoryId, planId, status, starts, ends, adminId]);
const invoice = (tenantId, factoryId, amount, status) => client.query(`INSERT INTO sobatnira.invoices(number, tenant_id,
  factory_id, period, amount, status, created_by) VALUES ($1, $2, $3, '2025-03-01', $4, $5, $6)`,
[`T-${randomUUID()}`, tenantId, factoryId, amount, status, adminId]);

// T1 pays plan A from 2025-01-01, T2 pays plan B from 2025-02-10, T3 is on a TRIAL of plan A.
const base = async () => {
  const t1 = await tenant('Tenant Satu');
  const f1 = await factory(t1);
  const t2 = await tenant('Tenant Dua');
  const f2 = await factory(t2);
  const t3 = await tenant('Tenant Tiga');
  const f3 = await factory(t3);
  await subscribe(t1, f1, planA, 'ACTIVE', '2025-01-01');
  await subscribe(t2, f2, planB, 'ACTIVE', '2025-02-10');
  await subscribe(t3, f3, planA, 'TRIAL', '2025-01-01');
  return { t1, f1, t2, f2, t3, f3 };
};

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
  planA = await plan('REV_A', 100000);
  planB = await plan('REV_B', 250000);
});
afterEach(async () => { if (!skip) await client.query('ROLLBACK'); });

test('revenue counts paid subscriptions per month', { skip }, async () => {
  await base();
  const r = await revenue('2025-01-15', '2025-03-31');
  assert.equal(r.currency, 'IDR');
  assert.deepEqual(r.months.map((m) => m.month), ['2025-01', '2025-02', '2025-03']);
  assert.deepEqual(month(r, '2025-01'), { month: '2025-01', mrr: '100000.00', payingTenants: 1, churnedTenants: 0,
    logoChurn: null, nrr: null });
  const feb = month(r, '2025-02');
  assert.deepEqual([feb.mrr, feb.payingTenants, feb.churnedTenants, feb.logoChurn, feb.nrr], ['350000.00', 2, 0, 0, 1]);
});

test('revenue churn and NRR follow ended and switched subscriptions', { skip }, async () => {
  const { t1, f1, f2 } = await base();
  await client.query("UPDATE sobatnira.factory_subscriptions SET status='ENDED', ends_on='2025-02-28' WHERE factory_id = ANY($1)", [[f1, f2]]);
  await subscribe(t1, f1, planB, 'ACTIVE', '2025-03-01');
  const mar = month(await revenue('2025-03-01', '2025-03-01'), '2025-03');
  assert.equal(mar.mrr, '250000.00');
  assert.equal(mar.payingTenants, 1);
  assert.equal(mar.churnedTenants, 1);
  assert.equal(mar.logoChurn, 0.5);
  assert.ok(Math.abs(mar.nrr - 0.7142857) < 1e-6, String(mar.nrr));
});

test('revenue excludes suspended factories and tenants', { skip }, async () => {
  const t1 = await tenant('Tenant Pabrik Nonaktif');
  await subscribe(t1, await factory(t1, false), planA, 'ACTIVE', '2025-01-01');
  const t2 = await tenant('Tenant Nonaktif', false);
  await subscribe(t2, await factory(t2), planA, 'ACTIVE', '2025-01-01');
  const jan = month(await revenue('2025-01-01', '2025-01-01'), '2025-01');
  assert.deepEqual([jan.mrr, jan.payingTenants], ['0.00', 0]);
});

test('revenue uses today as reference for the current month', { skip }, async () => {
  const d = await one(`SELECT to_char(j, 'YYYY-MM') m, j::text today, (j - 1)::text yesterday, (j + 1)::text tomorrow,
    date_trunc('month', j + 1) <> date_trunc('month', j) month_end
    FROM (SELECT (now() AT TIME ZONE 'Asia/Jakarta')::date j) x`);
  const t1 = await tenant('Tenant Masa Depan');
  // ends_on >= starts_on is enforced, so on the last day the fallback is a one-day subscription that ended yesterday.
  if (d.month_end) await subscribe(t1, await factory(t1), planB, 'ACTIVE', d.yesterday, d.yesterday);
  else await subscribe(t1, await factory(t1), planB, 'ACTIVE', d.tomorrow);
  const t2 = await tenant('Tenant Hari Ini');
  await subscribe(t2, await factory(t2), planA, 'ACTIVE', d.today);
  const cur = month(await revenue(d.today, d.today), d.m);
  assert.deepEqual([cur.mrr, cur.payingTenants], ['100000.00', 1]);
});

test('revenue tenant margin uses issued and paid invoices minus platform_costs', { skip }, async () => {
  const { t1, f1 } = await base();
  for (const [amount, status] of [[300000, 'PAID'], [50000, 'ISSUED'], [999, 'DRAFT'], [777, 'VOID']]) {
    await invoice(t1, f1, amount, status);
  }
  await client.query("INSERT INTO sobatnira.cost_rates(kind, unit_cost, effective_from) VALUES ('PHOTO', 1000, '2025-01-01')");
  await client.query(`INSERT INTO sobatnira.usage_events(tenant_id, factory_id, kind, quantity, idempotency_key, occurred_at)
    VALUES ($1, $2, 'PHOTO', 12, $3, '2025-03-10T03:00Z')`, [t1, f1, `rev:${randomUUID()}`]);
  const costs = (await one("SELECT sobatnira.platform_costs(NULL, '2025-03-01') j")).j;
  const cost = costs.items.filter((i) => i.tenantId === t1).reduce((s, i) => s + Number(i.variableCost), 0);
  assert.equal(cost, 12000);
  const r = await revenue('2025-01-01', '2025-03-01');
  const row = r.tenants.find((x) => x.tenantId === t1);
  assert.equal(row.tenantName, 'Tenant Satu');
  assert.equal(row.mrr, '100000.00');
  assert.equal(row.invoiced, '350000.00');
  assert.equal(Number(row.variableCost), cost);
  assert.equal(Number(row.grossMargin), 338000);
  assert.deepEqual(r.tenants.map((x) => x.tenantName), ['Tenant Dua', 'Tenant Satu']);
});

test('revenue function is not callable by client roles', { skip }, async () => {
  const fn = 'sobatnira.platform_revenue(date,date)';
  const can = async (role) => (await one('SELECT has_function_privilege($1, $2, $3) a', [role, fn, 'EXECUTE'])).a;
  assert.equal(await can('anon'), false);
  assert.equal(await can('authenticated'), false);
  if ((await one("SELECT to_regrole('sobatnira_app') IS NOT NULL e")).e) assert.equal(await can('sobatnira_app'), true);
});
