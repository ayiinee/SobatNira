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

test('owner grants, superadmin reads as the owner, revoke closes access, owner sees history', async (t) => {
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
  const users = {};
  for (const name of ['admin', 'owner', 'member']) {
    users[name] = randomUUID();
    await client.query("INSERT INTO auth.users(id, aud, role, email, created_at, updated_at) VALUES ($1, 'authenticated', 'authenticated', $2, now(), now())",
      [users[name], `${name}-${users[name]}@example.invalid`]);
  }
  await client.query('INSERT INTO sobatnira.platform_admins(user_id) VALUES ($1)', [users.admin]);
  const fn = async (name, args) => (await client.query(`SELECT sobatnira.${name}(${args.map((_, i) => `$${i + 1}`).join(',')}) AS j`, args)).rows[0].j;
  const w = (name, args) => fn(name, [users.admin, randomUUID(), 'h', ...args]);
  const { tenantId } = await w('platform_create_tenant', ['PT Support', null]);
  const { factoryId } = await w('platform_create_factory', [tenantId, 'Pabrik Support', null]);
  await w('platform_add_member', [factoryId, users.owner, 'owner', false, null]);
  await w('platform_add_member', [factoryId, users.member, 'admin', false, null]);

  // The fake Supabase answers with the user named in the token.
  const authServer = createServer((req, res) => {
    const token = (req.headers.authorization ?? '').split(' ')[1] ?? '';
    const who = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString() || '{}').who;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ id: users[who], aud: 'authenticated', email: `${who}@example.invalid` }));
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
  const as = (who) => (method, path, body) => fetch(base + path, { method,
    headers: { Authorization: `Bearer ${jwt({ aal: who === 'admin' ? 'aal2' : 'aal1', who })}`, 'content-type': 'application/json',
      ...(who === 'admin' && method === 'POST' ? { 'Idempotency-Key': randomUUID() } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const admin = as('admin'), owner = as('owner'), member = as('member');
  const ok = async (res) => { const text = await res.text(); assert.equal(res.status, 200, text); return JSON.parse(text); };
  const own = `/tenants/${tenantId}/factories/${factoryId}`;
  const support = `/platform/support/${factoryId}`;

  // Without a grant every support read is 403, including an unknown factory.
  for (const path of [`${support}/notes`, `${support}/production-report`, `${support}/profit-report`, `/platform/support/${randomUUID()}/notes`]) {
    const res = await admin('GET', path);
    assert.equal(res.status, 403, path);
    assert.equal((await res.json()).message, 'Izin akses support tidak aktif.');
  }

  // Superadmin asks; the owner sees the request and approves it for 24 hours.
  const { requestId } = await ok(await admin('POST', `/platform/factories/${factoryId}/support-requests`, { reason: 'Bantu cek nota' }));
  const state = await ok(await owner('GET', `${own}/support-access`));
  assert.equal(state.requests[0].id, requestId);
  assert.equal((await member('GET', `${own}/support-access`)).status, 403);
  assert.equal((await member('POST', `${own}/support-requests/${requestId}/approve`, { duration: '24h' })).status, 403);
  const granted = await ok(await owner('POST', `${own}/support-requests/${requestId}/approve`, { duration: '24h' }));
  assert.equal((await ok(await admin('GET', `/platform/factories/${factoryId}/support`))).active.id, granted.grantId);

  // Reads succeed as the owner and each one is audited.
  const notes = await admin('GET', `${support}/notes`);
  assert.equal(notes.headers.get('cache-control'), 'private, no-store');
  await ok(notes);
  await ok(await admin('GET', `${support}/production-report`));
  await ok(await admin('GET', `${support}/profit-report`));
  assert.equal((await admin('GET', `${support}/notes/${randomUUID()}`)).status, 404);
  const views = (await client.query("SELECT count(*)::int n FROM sobatnira.platform_audit_events WHERE action='support.view' AND target_factory_id=$1", [factoryId])).rows[0].n;
  assert.equal(views, 4);

  // Revoking closes access on the next request; the owner history shows who viewed what.
  await ok(await owner('POST', `${own}/support-access/${granted.grantId}/revoke`));
  assert.equal((await admin('GET', `${support}/notes`)).status, 403);
  const { items } = await ok(await owner('GET', `${own}/support-access/history`));
  assert.ok(items.some((i) => i.kind === 'VIEWED' && i.detail === 'production-report' && i.actor.startsWith('admin-')));
  assert.ok(items.some((i) => i.kind === 'REVOKED'));
  assert.equal((await owner('POST', `${own}/support-access`, { duration: '1d' })).status, 400);
});
