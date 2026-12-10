const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { createServer } = require('node:http');
const test = require('node:test');
const { Client } = require('pg');
const { createApplication } = require('../../dist/application');
const { loadConfiguration } = require('../../dist/config/backend.config');
const { postgresClientOptions } = require('../../dist/database/postgres.config');
const { Database } = require('../../dist/documents/database');
const { DatabaseService } = require('../../dist/database/database.service');

const jwt = (payload) => ['{"alg":"HS256"}', JSON.stringify(payload), 'sig']
  .map((part, i) => i < 2 ? Buffer.from(part).toString('base64url') : part).join('.');
const AAL2 = jwt({ aal: 'aal2' });

test('plan, subscription, quota, invoice and setting routes', async (t) => {
  const config = loadConfiguration();
  assert.ok(config.postgres, 'DATABASE_URL is required for this explicit integration test');
  assert.ok(['127.0.0.1', '[::1]', 'localhost'].includes(new URL(config.postgres.url).hostname),
    'Use a disposable loopback PostgreSQL server');
  const db = new Database();
  try { await db.migrate(); } finally { await db.onModuleDestroy(); }
  const client = new Client(postgresClientOptions(config));
  client.on('error', () => {});
  await client.connect();
  await client.query('BEGIN'); // the app's queries run on this connection, so everything rolls back
  const adminId = randomUUID();
  await client.query("INSERT INTO auth.users(id, aud, role, email, created_at, updated_at) VALUES ($1, 'authenticated', 'authenticated', $2, now(), now())", [adminId, `admin-${adminId}@example.invalid`]);
  await client.query('INSERT INTO sobatnira.platform_admins(user_id) VALUES ($1)', [adminId]);
  const tenantId = (await client.query("INSERT INTO sobatnira.tenants(name) VALUES ('PT Plans') RETURNING id")).rows[0].id;
  const factoryId = (await client.query("INSERT INTO sobatnira.factories(tenant_id, name) VALUES ($1, 'Pabrik Plans') RETURNING id", [tenantId])).rows[0].id;

  const authServer = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ id: adminId, aud: 'authenticated', email: 'synthetic@example.invalid' }));
  });
  authServer.listen(0, '127.0.0.1');
  await once(authServer, 'listening');
  const app = await createApplication({ envFile: false, env: {
    DATABASE_URL: config.postgres.url,
    SUPABASE_URL: `http://127.0.0.1:${authServer.address().port}`,
    SUPABASE_PUBLISHABLE_KEY: 'synthetic-publishable-key', LOG_LEVEL: 'silent', CONNECTION_TIMEOUT_MS: '2000' } });
  app.get(DatabaseService).query = (sql, values) => client.query(sql, values);
  await app.listen(0, '127.0.0.1');
  const base = await app.getUrl();
  t.after(async () => {
    await app.close();
    authServer.closeAllConnections();
    await new Promise((done) => authServer.close(done));
    await client.query('ROLLBACK').catch(() => {});
    await client.end();
  });
  const send = (method, path, body, key = randomUUID()) => fetch(base + path, { method,
    headers: { Authorization: `Bearer ${AAL2}`, 'content-type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const get = (path) => fetch(base + path, { headers: { Authorization: `Bearer ${AAL2}` } });
  const ok = async (res) => { const text = await res.text(); assert.equal(res.status, 200, text); return JSON.parse(text); };
  const audits = async (action, reason) => (await client.query(
    'SELECT count(*)::int AS n FROM sobatnira.platform_audit_events WHERE action=$1 AND reason=$2', [action, reason])).rows[0].n;
  const jakarta = new Date(Date.now() + 7 * 3_600_000).toISOString();
  const month = jakarta.slice(0, 7), first = `${month}-01`;

  // Plans
  const body = { code: 'PRO_1', name: ' Pro ', noteQuota: 100, aiReportQuota: 3, monthlyPrice: '1500000,5', overageNotePrice: 2000, reason: 'paket-baru' };
  const planKey = randomUUID();
  const plan = await ok(await send('POST', '/platform/plans', body, planKey));
  assert.deepEqual({ ...plan, id: undefined }, { id: undefined, code: 'PRO_1', name: 'Pro', noteQuota: 100, aiReportQuota: 3,
    monthlyPrice: '1500000.50', overageNotePrice: '2000.00', isActive: true });
  assert.equal((await ok(await send('POST', '/platform/plans', body, planKey))).id, plan.id);
  assert.equal(await audits('PLAN_CREATED', 'paket-baru'), 1);
  const dup = await send('POST', '/platform/plans', body);
  assert.equal(dup.status, 409);
  assert.equal((await dup.json()).message, 'Kode paket sudah dipakai.');
  const edited = await ok(await send('PUT', `/platform/plans/${plan.id}`, { ...body, name: 'Pro 2', isActive: true, reason: 'ubah-paket' }));
  assert.equal(edited.name, 'Pro 2');
  assert.equal(await audits('PLAN_UPDATED', 'ubah-paket'), 1);
  assert.equal((await send('PUT', `/platform/plans/${randomUUID()}`, { ...body, isActive: true })).status, 404);
  assert.equal((await (await get('/platform/plans')).json()).items.length >= 1, true);

  // Subscription and quota
  const inactive = await ok(await send('POST', '/platform/plans', { ...body, code: 'OFF_1', isActive: undefined }));
  await ok(await send('PUT', `/platform/plans/${inactive.id}`, { ...body, code: 'OFF_1', isActive: false }));
  const planOff = await send('POST', `/platform/factories/${factoryId}/subscriptions`, { planId: inactive.id, status: 'ACTIVE', startsOn: first });
  assert.equal(planOff.status, 409);
  assert.equal((await planOff.json()).message, 'Paket tidak aktif.');
  assert.deepEqual(await ok(await send('POST', `/platform/factories/${factoryId}/subscriptions`,
    { planId: plan.id, status: 'TRIAL', startsOn: first, reason: 'langganan' })), { ok: true });
  assert.equal(await audits('SUBSCRIPTION_SET', 'langganan'), 1);
  const quota = await ok(await get(`/platform/quota?month=${month}`));
  assert.equal(quota.month, month);
  const item = quota.items.find((i) => i.factoryId === factoryId);
  assert.equal(item.plan.code, 'PRO_1');
  assert.equal(item.notes.quota, 100);
  assert.equal(item.status, 'TRIAL');

  // Invoices
  const inv = await ok(await send('POST', '/platform/invoices', { factoryId, period: month, amount: '250000', note: 'bulan ini', reason: 'tagih' }));
  assert.match(inv.number, /^SN-\d{6}-\d{5,}$/);
  assert.equal(await audits('INVOICE_CREATED', 'tagih'), 1);
  const listed = (await ok(await get(`/platform/invoices?month=${month}&tenantId=${tenantId}`))).items;
  assert.equal(listed.length, 1);
  assert.deepEqual([listed[0].amount, listed[0].period, listed[0].status, listed[0].note], ['250000.00', first, 'DRAFT', 'bulan ini']);
  assert.deepEqual(await ok(await send('PUT', `/platform/invoices/${inv.invoiceId}`, { status: 'ISSUED', reason: 'terbit' })), { status: 'ISSUED', changed: true });
  await ok(await send('PUT', `/platform/invoices/${inv.invoiceId}`, { status: 'PAID', paidAt: `${first}T03:00:00Z`, reason: 'lunas' }));
  assert.equal(await audits('INVOICE_UPDATED', 'terbit') + await audits('INVOICE_UPDATED', 'lunas'), 2);
  assert.equal((await ok(await get('/platform/invoices'))).items[0].paidAt, `${first}T03:00:00.000Z`);
  const back = await send('PUT', `/platform/invoices/${inv.invoiceId}`, { status: 'DRAFT' });
  assert.equal(back.status, 409);
  assert.equal((await back.json()).message, 'Perubahan status tagihan tidak diizinkan.');
  assert.equal((await send('PUT', `/platform/invoices/${randomUUID()}`, { status: 'ISSUED' })).status, 404);

  // Settings
  const keyed = randomUUID();
  const set = await ok(await send('PUT', '/platform/settings/stuck_job_minutes', { value: 20, reason: 'atur' }, keyed));
  assert.deepEqual(set, { key: 'stuck_job_minutes', value: 20, changed: true });
  await ok(await send('PUT', '/platform/settings/stuck_job_minutes', { value: 20, reason: 'atur' }, keyed));
  assert.equal(await audits('SETTING_SET', 'atur'), 1);
  const settings = (await ok(await get('/platform/settings'))).items;
  assert.equal(settings.find((s) => s.key === 'stuck_job_minutes').value, 20);
  for (const [key, value] of [['stuck_job_minutes', 0], ['stuck_job_minutes', 241], ['quota_warning_percent', 100], ['nope', 5]]) {
    const res = await send('PUT', `/platform/settings/${key}`, { value });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).message, 'Nilai pengaturan tidak valid.');
  }

  // No body may produce a 5xx; the shared transaction must also stay usable.
  const sub = { planId: plan.id, status: 'ACTIVE', startsOn: first };
  const cases = [
    ['POST', '/platform/plans', { ...body, code: 'low' }], ['POST', '/platform/plans', { ...body, noteQuota: 0 }],
    ['POST', '/platform/plans', { ...body, aiReportQuota: -1 }], ['POST', '/platform/plans', { ...body, monthlyPrice: '99999999999999999' }],
    ['POST', '/platform/plans', { ...body, name: 'x'.repeat(101) }], ['POST', '/platform/plans', { ...body, name: 'a\u0000' }],
    ['POST', '/platform/plans', { ...body, noteQuota: 2147483648 }], ['POST', '/platform/plans', { ...body, reason: 'a\u0000' }],
    ['PUT', `/platform/plans/${plan.id}`, { ...body, isActive: 'x' }],
    ['POST', `/platform/factories/${factoryId}/subscriptions`, { ...sub, status: 'ENDED' }],
    ['POST', `/platform/factories/${factoryId}/subscriptions`, { ...sub, endsOn: '2000-01-01' }],
    ['POST', `/platform/factories/${factoryId}/subscriptions`, { ...sub, startsOn: '2026-02-30' }],
    ['POST', '/platform/invoices', { factoryId, period: month, amount: '-1' }],
    ['POST', '/platform/invoices', { factoryId, period: '2026-99', amount: '1' }],
    ['POST', '/platform/invoices', { factoryId, period: month, amount: '1', note: 'a\u0000' }],
    ['PUT', `/platform/invoices/${inv.invoiceId}`, { status: 'FOO' }], ['PUT', `/platform/invoices/${inv.invoiceId}`, { amount: '1e3' }],
    ['PUT', `/platform/invoices/${inv.invoiceId}`, { paidAt: '0000-01-01T00:00:00Z' }],
    ['PUT', '/platform/settings/stuck_job_minutes', { value: '5' }], ['PUT', '/platform/settings/stuck_job_minutes', {}],
  ];
  for (const [method, path, payload] of cases) {
    const res = await send(method, path, payload);
    assert.equal(res.status, 400, `${method} ${path} ${JSON.stringify(payload)} -> ${res.status} ${await res.text()}`);
  }
  assert.equal((await send('POST', '/platform/plans', body, null)).status, 400);
  assert.equal((await get('/platform/plans')).status, 200);
});
