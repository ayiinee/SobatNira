const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('node:http');
const test = require('node:test');
const { Client } = require('pg');
const { createApplication } = require('../../dist/application');
const { loadConfiguration } = require('../../dist/config/backend.config');
const { postgresClientOptions } = require('../../dist/database/postgres.config');
const { Database } = require('../../dist/documents/database');
const { DatabaseService } = require('../../dist/database/database.service');
const { buildUsageFixture } = require('./usage-fixture.cjs');

const jwt = (payload) => ['{"alg":"HS256"}', JSON.stringify(payload), 'sig']
  .map((part, i) => i < 2 ? Buffer.from(part).toString('base64url') : part).join('.');
const AAL2 = jwt({ aal: 'aal2' });
const AAL1 = jwt({ aal: 'aal1' });

test('usage, costs and cost-rate routes', async (t) => {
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
  const ids = await buildUsageFixture(client);
  await client.query('INSERT INTO sobatnira.platform_admins(user_id) VALUES ($1)', [ids.adminId]);
  await client.query('SELECT sobatnira.platform_usage_capture(NULL)');
  await client.query('SELECT sobatnira.platform_usage_rollup(NULL)');
  await client.query(`SELECT sobatnira.platform_set_cost_rate($1, 'PHOTO', 100, '2026-11-01', 'seed')`, [ids.adminId]);

  const authServer = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ id: ids.adminId, aud: 'authenticated', email: 'synthetic@example.invalid' }));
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
  const call = (method, path, body, token = AAL2) => fetch(base + path, { method,
    headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body && JSON.stringify(body) });
  const bodies = [];
  const ok = async (res, status = 200) => { const text = await res.text(); bodies.push(text); assert.equal(res.status, status, text); return JSON.parse(text); };

  const costs = await ok(await call('GET', '/platform/costs?month=2026-11'));
  assert.equal(costs.month, '2026-11');
  assert.equal(typeof costs.items[0].variableCost, 'string');
  assert.equal(costs.items[0].variableCost, '300.00'); // 3 photos x 100
  assert.match(costs.totals.costPerNote, /^\d+\.\d{2}$/);
  const usage = await ok(await call('GET', `/platform/usage?month=2026-11&factoryId=${ids.F1}`));
  assert.equal(usage.month, '2026-11');
  assert.equal(usage.items.find((i) => i.kind === 'NOTE_APPROVED').quantity, 2);
  assert.equal((await call('GET', '/platform/usage?month=2023-01')).status, 400);

  const put = { kind: 'WHATSAPP_MESSAGE', unitCost: '0.500000', effectiveFrom: '2026-11-10', reason: 'tarif uji' };
  assert.deepEqual(await ok(await call('PUT', '/platform/cost-rates', put)),
    { kind: 'WHATSAPP_MESSAGE', unitCost: '0.500000', currency: 'IDR', effectiveFrom: '2026-11-10' });
  const audit = await client.query("SELECT count(*)::int AS n FROM sobatnira.platform_audit_events WHERE action='COST_RATE_SET' AND reason='tarif uji'");
  assert.equal(audit.rows[0].n, 1);
  const rates = await ok(await call('GET', '/platform/cost-rates'));
  const wa = rates.items.find((r) => r.kind === 'WHATSAPP_MESSAGE');
  assert.equal(wa.unitCost, '0.500000');
  assert.equal(wa.effectiveFrom, '2026-11-10');
  assert.equal(typeof wa.current, 'boolean');

  assert.equal((await call('GET', '/platform/costs', undefined, AAL1)).status, 403);
  assert.equal((await call('PUT', '/platform/cost-rates', put, AAL1)).status, 403);
  for (const key of ['extraction', 'envelope', 'phone_e164']) assert.ok(bodies.every((b) => !b.includes(`"${key}"`)), key);

  // Last: a duplicate aborts the shared transaction.
  const dup = await call('PUT', '/platform/cost-rates', put);
  assert.equal(dup.status, 409);
  assert.equal((await dup.json()).message, 'Tarif untuk jenis dan tanggal itu sudah ada.');
});
