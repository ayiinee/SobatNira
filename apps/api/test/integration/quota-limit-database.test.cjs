const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const { intakeFixture } = require('./intake-fixture.cjs');
const { ReportExports } = require('../../dist/production/report-exports');
const { DatabaseService } = require('../../dist/database/database.service');

const payload = { from: '2026-11-01T00:00:00Z', before: '2026-11-02T00:00:00Z', synthetic: false };
const target = (n) => ({ phone: '+12025550101', messageId: `quota-${n}` });

async function withReports(work, committed = false) {
  const env = { REPORT_EXPORT_ENABLED: 'true', WHATSAPP_ADAPTER_INTERNAL_TOKEN: 'q'.repeat(40) };
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  const f = await intakeFixture(committed);
  const owner = { userId: f.ids.owner, tenantId: f.ids.tenant, factoryId: f.ids.factory, factoryName: 'Synthetic factory', role: 'owner' };
  const planned = []; // plan and subscription rows are removed by the caller when committed
  const subscribe = async (aiQuota, factoryId = f.ids.factory) => {
    const { rows: [plan] } = await f.client.query(
      `INSERT INTO sobatnira.plans(code,name,note_quota,ai_report_quota,monthly_price,overage_note_price)
       VALUES ($1,'Paket Uji',10,$2,0,0) RETURNING id`, [`Q${randomUUID().slice(0, 8).toUpperCase().replace(/-/g, '')}`, aiQuota]);
    await f.client.query('INSERT INTO sobatnira.platform_admins(user_id) VALUES ($1) ON CONFLICT DO NOTHING', [f.ids.admin]);
    await f.client.query(`INSERT INTO sobatnira.factory_subscriptions(tenant_id,factory_id,plan_id,status,starts_on,created_by)
      VALUES ($1,$2,$3,'ACTIVE','2026-01-01',$4)`, [f.ids.tenant, factoryId, plan.id, f.ids.admin]);
    planned.push(plan.id);
  };
  try {
    await work({ f, owner, reports: f.app.get(ReportExports), subscribe, planned });
  } finally {
    try {
      if (committed) {
        await f.client.query('DELETE FROM sobatnira.report_exports WHERE tenant_id=$1', [f.ids.tenant]);
        await f.client.query('DELETE FROM sobatnira.factory_subscriptions WHERE tenant_id=$1', [f.ids.tenant]);
        await f.client.query('DELETE FROM sobatnira.plans WHERE id = ANY($1)', [planned]);
        await f.client.query('DELETE FROM sobatnira.platform_admins WHERE user_id=$1', [f.ids.admin]);
      }
    } finally {
      await f.close();
      for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    }
  }
}

const exhausted = (error) => error.getStatus?.() === 409 && error.message === 'AI_REPORT_QUOTA_EXHAUSTED';

test('owner agent report request with delivery target is refused with AI_REPORT_QUOTA_EXHAUSTED when ai_report_quota_left is 0', () =>
  withReports(async ({ owner, reports, subscribe, f }) => {
    await subscribe(1);
    assert.equal((await reports.request(owner, randomUUID(), payload, target(1))).status, 'QUEUED');
    const { rows: [left] } = await f.client.query('SELECT sobatnira.ai_report_quota_left($1,$2) AS n', [f.ids.tenant, f.ids.factory]);
    assert.equal(left.n, 0);
    await assert.rejects(reports.request(owner, randomUUID(), payload, target(2)), exhausted);
    const { rows: [count] } = await f.client.query('SELECT count(*)::int AS n FROM sobatnira.report_exports WHERE factory_id=$1', [f.ids.factory]);
    assert.equal(count.n, 1);
  }));

test('the same messageId created before exhaustion still returns its report', () =>
  withReports(async ({ owner, reports, subscribe }) => {
    await subscribe(1);
    const key = randomUUID();
    const first = await reports.request(owner, key, payload, target(1));
    assert.equal((await reports.request(owner, key, payload, target(1))).id, first.id);
  }));

test('Flutter export without target is not limited', () =>
  withReports(async ({ owner, reports, subscribe }) => {
    await subscribe(0);
    await assert.rejects(reports.request(owner, randomUUID(), payload, target(1)), exhausted);
    assert.equal((await reports.request(owner, randomUUID(), payload)).status, 'QUEUED');
  }));

test('factory without subscription is not limited', () =>
  withReports(async ({ owner, reports }) => {
    assert.equal((await reports.request(owner, randomUUID(), payload, target(1))).status, 'QUEUED');
  }));

test('GET quota returns the shape for the owner and 403 for an admin', () =>
  withReports(async ({ f, subscribe }) => {
    await subscribe(3);
    const month = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 7);
    const owner = await f.request(`${f.root}/quota`, 'GET', undefined, 'fixture-owner');
    assert.equal(owner.status, 200, JSON.stringify(owner.body));
    assert.deepEqual(owner.body, { month, plan: { code: owner.body.plan.code, name: 'Paket Uji' },
      notes: { used: 0, quota: 10 }, aiReports: { used: 0, quota: 3 }, overageNotes: 0, level: null,
      notesLevel: null, aiLevel: null });
    assert.equal((await f.request(`${f.root}/quota?month=2020-01`, 'GET', undefined, 'fixture-owner')).status, 400);
    assert.equal((await f.request(`${f.root}/quota`, 'GET')).status, 403);
    const none = await f.request(`${f.siblingRoot}/quota`, 'GET', undefined, 'fixture-owner');
    assert.equal(none.status, 403);
  }));

test('two concurrent targeted requests with 1 quota left produce exactly one report and one AI_REPORT_QUOTA_EXHAUSTED', () =>
  withReports(async ({ owner, reports, subscribe, f }) => {
    await subscribe(1);
    // PGlite serializes sessions, so also pin the lock order: lock, key lookup, quota check, insert, all in one transaction.
    const db = f.app.get(DatabaseService), seen = [], transaction = db.transaction.bind(db);
    db.transaction = (work) => transaction((tx) => work({ query: (text, values) => { seen.push(text); return tx.query(text, values); } }));
    const results = await Promise.allSettled([
      reports.request(owner, randomUUID(), payload, target(1)), reports.request(owner, randomUUID(), payload, target(2))]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1, JSON.stringify(results));
    assert.ok(exhausted(results.find((r) => r.status === 'rejected').reason));
    const { rows: [count] } = await f.client.query('SELECT count(*)::int AS n FROM sobatnira.report_exports WHERE factory_id=$1', [f.ids.factory]);
    assert.equal(count.n, 1);
    const order = seen.map((q) => /pg_advisory_xact_lock/.test(q) ? 'lock' : /ai_report_quota_left/.test(q) ? 'quota' : /INSERT INTO sobatnira.report_exports/.test(q) ? 'insert' : 'other');
    assert.deepEqual(order.slice(0, 4), ['lock', 'other', 'quota', 'insert']);
  }, true));

test('two concurrent targeted requests with the same key and 1 quota left both return the same report', () =>
  withReports(async ({ owner, reports, subscribe }) => {
    await subscribe(1);
    const key = randomUUID();
    const results = await Promise.allSettled([reports.request(owner, key, payload, target(1)), reports.request(owner, key, payload, target(1))]);
    assert.deepEqual(results.map((r) => r.status), ['fulfilled', 'fulfilled'], JSON.stringify(results));
    assert.equal(results[0].value.id, results[1].value.id);
  }, true));
