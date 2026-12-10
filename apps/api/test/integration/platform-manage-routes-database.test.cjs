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

test('tenant, factory, invitation and membership write routes', async (t) => {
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
  const [adminId, memberId] = [randomUUID(), randomUUID()];
  const memberEmail = `member-${memberId}@example.invalid`;
  for (const [id, email] of [[adminId, `admin-${adminId}@example.invalid`], [memberId, memberEmail]])
    await client.query("INSERT INTO auth.users(id, aud, role, email, created_at, updated_at) VALUES ($1, 'authenticated', 'authenticated', $2, now(), now())", [id, email]);
  await client.query('INSERT INTO sobatnira.platform_admins(user_id) VALUES ($1)', [adminId]);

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
  const post = (path, body, key = randomUUID()) => fetch(base + path, { method: 'POST',
    headers: { Authorization: `Bearer ${AAL2}`, 'content-type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
    body: JSON.stringify(body) });
  const ok = async (res) => { const text = await res.text(); assert.equal(res.status, 200, text); return JSON.parse(text); };
  const audits = async (action, reason) => (await client.query(
    'SELECT count(*)::int AS n FROM sobatnira.platform_audit_events WHERE action=$1 AND reason=$2', [action, reason])).rows[0].n;

  assert.equal((await post('/platform/tenants', { name: 'PT Uji' }, null)).status, 400);

  const tenant = await ok(await post('/platform/tenants', { name: ' PT Uji ', reason: 'tenant-baru' }));
  assert.match(tenant.tenantId, /^[0-9a-f-]{36}$/);
  assert.equal(await audits('TENANT_CREATED', 'tenant-baru'), 1);

  const factory = await ok(await post(`/platform/tenants/${tenant.tenantId}/factories`, { name: 'Pabrik 1', reason: 'pabrik-baru' }));
  assert.equal(await audits('FACTORY_CREATED', 'pabrik-baru'), 1);
  const factoryId = factory.factoryId;

  const inviteKey = randomUUID();
  const invite = { factoryId, email: memberEmail.toUpperCase(), role: 'admin', reason: 'undang' };
  assert.deepEqual(await ok(await post('/platform/invitations', invite, inviteKey)), { userId: memberId, role: 'admin', isActive: true, inviteSent: false });
  assert.equal(await audits('MEMBER_ADDED', 'undang'), 1);
  // Double click with the same key replays without a second audit row.
  assert.equal((await ok(await post('/platform/invitations', invite, inviteKey))).userId, memberId);
  assert.equal(await audits('MEMBER_ADDED', 'undang'), 1);

  const base2 = `/platform/factories/${factoryId}/members/${memberId}`;
  assert.equal((await post(`${base2}/deactivate`, {})).status, 400);
  const off = await ok(await post(`${base2}/deactivate`, { reason: 'keluar' }));
  assert.deepEqual(off, { userId: memberId, role: 'admin', isActive: false, changed: true });
  assert.equal(await audits('MEMBER_DEACTIVATED', 'keluar'), 1);
  const on = await ok(await post(`${base2}/activate`, { reason: 'kembali' }));
  assert.equal(on.isActive, true);
  assert.equal(await audits('MEMBER_ACTIVATED', 'kembali'), 1);

  const susKey = randomUUID();
  await ok(await post(`/platform/factories/${factoryId}/suspend`, { reason: 'tunggakan' }, susKey));
  await ok(await post(`/platform/factories/${factoryId}/suspend`, { reason: 'tunggakan' }, susKey));
  assert.equal(await audits('FACTORY_SUSPENDED', 'tunggakan'), 1);
  await ok(await post(`/platform/factories/${factoryId}/activate`, { reason: 'lunas' }));
  assert.equal(await audits('FACTORY_ACTIVATED', 'lunas'), 1);
  await ok(await post(`/platform/tenants/${tenant.tenantId}/suspend`, { reason: 'tenant-off' }));
  await ok(await post(`/platform/tenants/${tenant.tenantId}/activate`, { reason: 'tenant-on' }));
  assert.equal(await audits('TENANT_SUSPENDED', 'tenant-off') + await audits('TENANT_ACTIVATED', 'tenant-on'), 2);

  // Error mapping and key reuse (functions return errors, so the shared transaction stays usable).
  const reused = await post('/platform/tenants', { name: 'Lain' }, susKey);
  assert.equal(reused.status, 409);
  assert.equal((await reused.json()).message, 'Idempotency-Key sudah dipakai untuk permintaan lain.');
  const missing = await post(`/platform/factories/${randomUUID()}/suspend`, { reason: 'x' });
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).message, 'Pabrik tidak ditemukan.');
  const conflict = await post('/platform/invitations', { factoryId, email: memberEmail, role: 'owner' });
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).message, 'Akun ini sudah terdaftar dengan peran lain di pabrik ini.');
});
