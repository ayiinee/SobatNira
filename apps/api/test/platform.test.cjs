const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('node:http');
const test = require('node:test');
const { createApplication } = require('../dist/application');
const { PlatformRepository } = require('../dist/platform/platform.repository');
const { PlatformRateLimiter } = require('../dist/platform/platform-rate-limit');

const SUPER = '40000000-0000-4000-8000-000000000001';
const OWNER = '30000000-0000-4000-8000-000000000001';
const jwt = (payload) => ['{"alg":"HS256"}', JSON.stringify(payload), 'sig']
  .map((part, i) => i < 2 ? Buffer.from(part).toString('base64url') : part).join('.');
const AAL2 = jwt({ aal: 'aal2' });
const AAL1 = jwt({ aal: 'aal1' });

async function fixture(t, environment, limiter) {
  const users = { 'owner-token': OWNER, [AAL1]: SUPER, [AAL2]: SUPER };
  const authServer = createServer((req, res) => {
    const id = users[req.headers.authorization?.replace(/^Bearer /, '')];
    res.setHeader('content-type', 'application/json');
    if (!id) { res.writeHead(401); return res.end('{}'); }
    res.end(JSON.stringify({ id, aud: 'authenticated', email: 'synthetic@example.invalid' }));
  });
  authServer.listen(0, '127.0.0.1');
  await once(authServer, 'listening');
  const env = { SUPABASE_URL: `http://127.0.0.1:${authServer.address().port}`,
    SUPABASE_PUBLISHABLE_KEY: 'synthetic-publishable-key', LOG_LEVEL: 'silent', CONNECTION_TIMEOUT_MS: '100',
    ...(environment ? { NODE_ENV: environment } : {}) };
  const app = await createApplication({ envFile: false, env });
  const repository = app.get(PlatformRepository);
  const state = { calls: 0, access: { userId: SUPER, role: 'superadmin' } };
  repository.findPlatformAccess = async () => { state.calls++; return state.access; };
  if (limiter) {
    const real = app.get(PlatformRateLimiter);
    real.take = limiter.take.bind(limiter);
  }
  await app.listen(0, '127.0.0.1');
  const base = await app.getUrl();
  t.after(async () => {
    await app.close();
    authServer.closeAllConnections();
    await new Promise((done) => authServer.close(done));
  });
  return { state, request: (token, headers = {}) => fetch(base + '/platform/me', {
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers } }) };
}

test('platform/me rejects missing token, factory token and aal1', async (t) => {
  const f = await fixture(t);
  assert.equal((await f.request()).status, 401);
  assert.equal((await f.request('owner-token')).status, 403);
  const aal1 = await f.request(AAL1);
  assert.equal(aal1.status, 403);
  assert.equal((await aal1.json()).message, 'Sesi superadmin memerlukan verifikasi MFA.');
  assert.equal(f.state.calls, 0);
});

test('platform/me returns the superadmin and rechecks the database every request', async (t) => {
  const f = await fixture(t);
  for (let i = 0; i < 2; i++) {
    const response = await f.request(AAL2);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.userId, SUPER);
    assert.equal(body.role, 'superadmin');
    assert.ok(body.modules.includes('overview'));
  }
  assert.equal(f.state.calls, 2);
  f.state.access = undefined;
  const denied = await f.request(AAL2);
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).message, 'Akses superadmin tidak diizinkan.');
  assert.equal(f.state.calls, 3);
  f.state.access = { userId: SUPER, role: 'unknown-role' };
  assert.equal((await f.request(AAL2)).status, 403);
  assert.equal(f.state.calls, 4);
});

test('x-dev-* headers never reach platform routes', async (t) => {
  const f = await fixture(t, 'development');
  const response = await f.request(undefined, { 'x-dev-user-id': SUPER,
    'x-dev-tenant-id': '10000000-0000-4000-8000-000000000001',
    'x-dev-factory-id': '20000000-0000-4000-8000-000000000001', 'x-dev-role': 'owner' });
  assert.equal(response.status, 401);
  assert.equal(f.state.calls, 0);
});

test('PlatformRateLimiter allows limit per window per key', () => {
  let t = 0;
  const limiter = new PlatformRateLimiter(2, 1000, () => t);
  assert.deepEqual([limiter.take('u'), limiter.take('u'), limiter.take('u')], [true, true, false]);
  assert.equal(limiter.take('other'), true);
  t += 1000;
  assert.equal(limiter.take('u'), true);
});

test('platform/me returns 429 when the limiter is exhausted', async (t) => {
  const f = await fixture(t, undefined, new PlatformRateLimiter(2, 60000));
  assert.equal((await f.request(AAL2)).status, 200);
  assert.equal((await f.request(AAL2)).status, 200);
  const limited = await f.request(AAL2);
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).message, 'Terlalu banyak permintaan. Coba lagi sebentar.');
});
