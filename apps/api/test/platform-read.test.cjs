const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('node:http');
const test = require('node:test');
const { createApplication } = require('../dist/application');
const { PlatformRepository } = require('../dist/platform/platform.repository');
const { PlatformStatusService } = require('../dist/platform/platform-status.service');
const { PlatformReadRepository } = require('../dist/platform/platform-read.repository');
const { parseRange, parseLimit, encodeCursor, decodeCursor, cursorTimestamp, cursorUuid, cursorDigits } = require('../dist/platform/platform-query');

const SUPER = '40000000-0000-4000-8000-000000000001';
const F1 = '20000000-0000-4000-8000-000000000001';
const MISSING = '10000000-0000-4000-8000-0000000000ff';
const jwt = (payload) => ['{"alg":"HS256"}', JSON.stringify(payload), 'sig']
  .map((part, i) => i < 2 ? Buffer.from(part).toString('base64url') : part).join('.');
const AAL2 = jwt({ aal: 'aal2' });
const AAL1 = jwt({ aal: 'aal1' });

async function fixture(t) {
  const authServer = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ id: SUPER, aud: 'authenticated', email: 'synthetic@example.invalid' }));
  });
  authServer.listen(0, '127.0.0.1');
  await once(authServer, 'listening');
  const app = await createApplication({ envFile: false, env: {
    SUPABASE_URL: `http://127.0.0.1:${authServer.address().port}`,
    SUPABASE_PUBLISHABLE_KEY: 'synthetic-publishable-key', LOG_LEVEL: 'silent', CONNECTION_TIMEOUT_MS: '100' } });
  app.get(PlatformRepository).findPlatformAccess = async () => ({ userId: SUPER, role: 'superadmin' });
  const repository = app.get(PlatformReadRepository);
  const calls = [];
  const status = app.get(PlatformStatusService);
  repository.queues = async () => ({ stuck: 0 });
  const tenant = (n) => ({ id: `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`, name: `T${n}`,
    isActive: true, createdAt: '2026-11-01T00:00:00.000Z', lastApprovedAt: null, factories: [] });
  repository.tenants = async (cursor, limit) => {
    calls.push(['tenants', cursor, limit]);
    return { items: Array.from({ length: limit }, (_, i) => tenant(i + 1)), nextCursor: ['2026-11-01 00:00:00+00', F1] };
  };
  repository.tenant = async (id) => (id === MISSING ? undefined : { ...tenant(1), memberCount: 2 });
  repository.factoryUsers = async () => [{ kind: 'operator', id: 'o1', display: 'Budi (+62•••1234)', role: 'operator',
    isActive: true, reviewActive: null, lastActivityAt: null, mismatch: false }];
  repository.audit = async (input) => { calls.push(['audit', input]); return { items: [], nextCursor: null }; };
  await app.listen(0, '127.0.0.1');
  const base = await app.getUrl();
  t.after(async () => {
    await app.close();
    authServer.closeAllConnections();
    await new Promise((done) => authServer.close(done));
  });
  return { calls, read: repository, status, get: (path, token = AAL2) => fetch(base + path, { headers: { Authorization: `Bearer ${token}` } }) };
}

test('parseRange accepts Jakarta days and rejects bad ranges', () => {
  const now = new Date('2026-12-10T05:00:00Z');
  assert.deepEqual(parseRange('2026-11-01', '2026-11-30', now),
    { from: new Date('2026-10-31T17:00:00Z'), to: new Date('2026-11-30T17:00:00Z') });
  assert.equal(parseRange(undefined, undefined, now).to.toISOString(), '2026-12-10T17:00:00.000Z');
  assert.equal(parseRange(undefined, undefined, now).from.toISOString(), '2026-11-10T17:00:00.000Z');
  // 180 days inclusive is the maximum
  assert.doesNotThrow(() => parseRange('2026-06-04', '2026-11-30', now));
  assert.throws(() => parseRange('2026-06-03', '2026-11-30', now), /Rentang tanggal tidak valid/);
  for (const [f, t] of [['2026-11-30', '2026-11-01'], ['2026-01-01', '2026-12-01'], ['2026-02-30', '2026-03-01'], ['11/01/2026', '2026-11-30']])
    assert.throws(() => parseRange(f, t, now), /Rentang tanggal tidak valid/);
});

test('parseLimit and cursor helpers validate input', () => {
  assert.equal(parseLimit(), 50);
  assert.equal(parseLimit('100'), 100);
  for (const bad of ['0', '101', '1.5', 'abc', '-1']) assert.throws(() => parseLimit(bad), /Parameter limit tidak valid/);
  assert.deepEqual(decodeCursor(encodeCursor(['a', 'b']), [() => true, () => true]), ['a', 'b']);
  assert.equal(decodeCursor(undefined, [cursorUuid]), null);
  assert.throws(() => decodeCursor(encodeCursor(['a']), [cursorUuid, cursorUuid]), /Cursor tidak valid/);
  assert.throws(() => decodeCursor('%%%', [cursorUuid]), /Cursor tidak valid/);
});

test('well-formed cursors with junk parts give 400, not 500', async (t) => {
  const f = await fixture(t);
  for (const parts of [['abc', 'def'], ['2026-02-30 00:00:00+00', MISSING], ['2026-11-01 00:00:00+00', 'nope']])
    assert.equal((await f.get('/platform/tenants?cursor=' + encodeCursor(parts))).status, 400);
  for (const parts of [['abc'], ['1', '2'], ['1; DROP']]) {
    const r = await f.get('/platform/audit?cursor=' + encodeCursor(parts));
    assert.equal(r.status, 400);
    assert.equal((await r.json()).message, 'Cursor tidak valid.');
  }
  assert.ok(cursorTimestamp('2026-11-01 00:00:00.123456+00') && cursorDigits('42'));
});

test('repository asks for limit+1 rows and trims to detect the next page', async () => {
  const rows = Array.from({ length: 3 }, (_, i) => ({ id: `id${i}`, name: 'n', is_active: true, factories: [],
    created_at: new Date(0), last_approved_at: null, cursor_created: `ts${i}` }));
  const seen = [];
  const repo = new PlatformReadRepository({ query: async (_sql, values) => { seen.push(values); return { rows }; } });
  const page = await repo.tenants(null, 2);
  assert.equal(seen[0][2], 3);
  assert.equal(page.items.length, 2);
  assert.deepEqual(page.nextCursor, ['ts1', 'id1']);
  assert.equal((await repo.tenants(null, 3)).nextCursor, null);
});

test('tenant routes paginate and never leak note content', async (t) => {
  const f = await fixture(t);
  const page = await f.get('/platform/tenants?limit=50');
  assert.equal(page.status, 200);
  const body = await page.json();
  assert.equal(body.items.length, 50);
  assert.ok(body.nextCursor);
  assert.deepEqual(f.calls[0], ['tenants', null, 50]);
  const next = await f.get('/platform/tenants?limit=5&cursor=' + body.nextCursor);
  assert.equal(next.status, 200);
  assert.deepEqual(f.calls[1], ['tenants', ['2026-11-01 00:00:00+00', F1], 5]);
  assert.equal((await f.get('/platform/tenants?cursor=%%%')).status, 400);
  assert.equal((await f.get('/platform/tenants?limit=101')).status, 400);
  assert.equal((await f.get('/platform/tenants/not-a-uuid')).status, 400);
  const missing = await f.get('/platform/tenants/' + MISSING);
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).message, 'Tenant tidak ditemukan.');
  assert.equal((await (await f.get('/platform/tenants/' + F1)).json()).memberCount, 2);
  assert.equal((await f.get('/platform/audit?from=2026-01-01&to=2026-12-01')).status, 400);
  assert.equal((await f.get('/platform/audit?tenantId=nope')).status, 400);
  assert.ok(!JSON.stringify(body).match(/"(extraction|envelope|phone_e164)"/));
});

test('users and audit routes pass parsed parameters to the repository', async (t) => {
  const f = await fixture(t);
  const users = await f.get(`/platform/factories/${F1}/users`);
  assert.equal(users.status, 200);
  assert.equal((await users.json()).items[0].display, 'Budi (+62•••1234)');
  assert.equal((await f.get('/platform/factories/x/users')).status, 400);
  const audit = await f.get(`/platform/audit?tenantId=${F1}&from=2026-11-01&to=2026-11-30&cursor=${encodeCursor(['42'])}&limit=10`);
  assert.equal(audit.status, 200);
  const [, input] = f.calls[0];
  assert.equal(input.tenantId, F1);
  assert.equal(input.beforeId, '42');
  assert.equal(input.limit, 10);
  assert.equal(input.to.toISOString(), '2026-11-30T17:00:00.000Z');
});

test('platform read routes require aal2 platform access', async (t) => {
  const f = await fixture(t);
  for (const path of ['/platform/tenants', `/platform/factories/${F1}/users`, '/platform/audit']) {
    const response = await f.get(path, AAL1);
    assert.equal(response.status, 403);
    assert.equal((await response.json()).message, 'Sesi superadmin memerlukan verifikasi MFA.');
  }
});

test('metrics routes validate input and pass Jakarta range', async (t) => {
  const f = await fixture(t);
  let seen;
  f.read.adoption = async (range) => { seen = range; return { weeklyActiveFactories: 0, factories: [] }; };
  const res = await f.get('/platform/metrics/adoption?from=2026-11-01&to=2026-11-30');
  assert.equal(res.status, 200);
  assert.equal(seen.from.toISOString(), '2026-10-31T17:00:00.000Z');
  const body = await res.json();
  assert.deepEqual([body.from, body.to], ['2026-11-01', '2026-11-30']);
  assert.equal((await f.get('/platform/metrics/adoption?from=2026-01-01&to=2026-12-01')).status, 400);
  let type;
  f.read.aiQuality = async (_range, documentType) => { type = documentType; return { total: 0 }; };
  assert.equal((await f.get('/platform/metrics/ai-quality?documentType=PRODUCTION_NOTE')).status, 200);
  assert.equal(type, 'PRODUCTION_NOTE');
  assert.equal((await f.get('/platform/metrics/ai-quality')).status, 200);
  assert.equal(type, null);
  const bad = await f.get('/platform/metrics/ai-quality?documentType=NOTA');
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).message, 'Tipe nota tidak valid.');
  for (const path of ['/platform/metrics/adoption', '/platform/metrics/ai-quality', '/platform/system/status'])
    assert.equal((await f.get(path, AAL1)).status, 403);
});

test('system status caches probes for 30 seconds', async (t) => {
  const f = await fixture(t);
  let probes = 0;
  f.status.probe = async () => { probes++; return []; };
  const first = await (await f.get('/platform/system/status')).json();
  await f.get('/platform/system/status');
  assert.equal(probes, 1);
  assert.deepEqual([first.services, first.queues], [[], { stuck: 0 }]);
});
