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
const rows = async (sql, values) => (await client.query(sql, values)).rows;
const call = async (fn, args) => (await rows(`SELECT sobatnira.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) AS j`, args))[0].j;
const write = (fn, args) => call(fn, [adminId, randomUUID(), 'h', ...args]);
const user = async () => {
  const id = randomUUID();
  await client.query("INSERT INTO auth.users(id, aud, role, email, created_at, updated_at) VALUES ($1, 'authenticated', 'authenticated', $2, now(), now())",
    [id, `synthetic-${id}@example.invalid`]);
  return id;
};
const setup = async (name = 'A') => {
  const { tenantId } = await write('platform_create_tenant', [`Tenant ${name}`, null]);
  const { factoryId } = await write('platform_create_factory', [tenantId, `Pabrik ${name}`, null]);
  const ownerId = await user();
  assert.equal((await write('platform_add_member', [factoryId, ownerId, 'owner', false, null])).ok, true);
  return { tenantId, factoryId, ownerId };
};
// Inserts a grant with times relative to now(); returns its id.
const grantRow = async (f, start, end, revoked = null) => (await rows(
  `INSERT INTO sobatnira.support_access_grants(tenant_id, factory_id, granted_by, duration, starts_at, expires_at, revoked_at, revoked_by)
   VALUES ($1, $2, $3, '24h', now() + $4::interval, now() + $5::interval, now() + $6::interval, CASE WHEN $6::text IS NULL THEN NULL ELSE $3::uuid END) RETURNING id`,
  [f.tenantId, f.factoryId, f.ownerId, start, end, revoked]))[0].id;
const view = (f, grantId, at = '0 hours') => client.query(
  "INSERT INTO sobatnira.platform_audit_events(actor_user_id, action, target_tenant_id, target_factory_id, metadata, created_at) VALUES ($1, 'support.view', $2, $3, $4, now() + $5::interval)",
  [adminId, f.tenantId, f.factoryId, JSON.stringify({ source: 'notes', ref: null, grantId }), at]);
const news = (f, since = '-1 day') => rows(
  'SELECT kind, dedupe_key, data, occurred_at FROM sobatnira.whatsapp_platform_news($1, now() + $2::interval) ORDER BY dedupe_key', [f.factoryId, since]);
const alertRow = (f, kind, threshold, used, quota, created = '0 hours') => client.query(
  "INSERT INTO sobatnira.quota_alerts(factory_id, period, kind, threshold, used, quota, created_at) VALUES ($1, '2026-12-01', $2, $3, $4, $5, now() + $6::interval)",
  [f.factoryId, kind, threshold, used, quota, created]);
const requestRow = (f, status, created, expires) => client.query(
  `INSERT INTO sobatnira.support_access_requests(id, tenant_id, factory_id, requested_by, reason, status, created_at, expires_at, decided_at)
   VALUES ($1, $2, $3, $4, 'Cek stok', $5, now() + $6::interval, now() + $7::interval, CASE WHEN $5 = 'PENDING' THEN NULL ELSE now() END) RETURNING id`,
  [randomUUID(), f.tenantId, f.factoryId, adminId, status, created, expires]);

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
  adminId = await user();
  await client.query('INSERT INTO sobatnira.platform_admins(user_id) VALUES ($1)', [adminId]);
});
afterEach(async () => { if (!skip) await client.query('ROLLBACK'); });

test('quota alert becomes one QUOTA row', { skip }, async () => {
  const f = await setup();
  await alertRow(f, 'NOTE', 80, 8, 10);
  assert.deepEqual((await news(f)).map(({ occurred_at, ...r }) => r), [{
    kind: 'QUOTA', dedupe_key: '2026-12-01:NOTE:80',
    data: { event: 'QUOTA', quotaKind: 'NOTE', threshold: 80, used: 8, quota: 10, period: '2026-12-01' },
  }]);
});

test('pending request is listed, decided or expired request is not', { skip }, async () => {
  const f = await setup();
  const pending = (await requestRow(f, 'PENDING', '-1 hour', '70 hours')).rows[0].id;
  await requestRow(f, 'APPROVED', '-1 hour', '70 hours');
  await requestRow(f, 'REJECTED', '-1 hour', '70 hours');
  await requestRow(f, 'PENDING', '-80 hours', '-8 hours');
  const [r, ...rest] = await news(f, '-100 hours');
  assert.equal(rest.length, 0);
  assert.equal(r.kind, 'SUPPORT');
  assert.equal(r.dedupe_key, `requested:${pending}`);
  assert.deepEqual(Object.keys(r.data).sort(), ['event', 'expiresAt', 'reason']);
  assert.equal(r.data.event, 'REQUESTED');
  assert.equal(r.data.reason, 'Cek stok');
});

test('only the first view of a grant is OPENED', { skip }, async () => {
  const f = await setup();
  const g = await grantRow(f, '-1 hour', '23 hours');
  await view(f, g, '-30 minutes');
  await view(f, g, '-10 minutes');
  const [r, ...rest] = await news(f);
  assert.equal(rest.length, 0);
  assert.equal(r.dedupe_key, `opened:${g}`);
  assert.equal(r.data.event, 'OPENED');
  assert.ok(r.data.expiresAt);
  assert.ok(Math.abs(r.occurred_at.getTime() - (Date.now() - 30 * 60000)) < 60000);
});

test('a first view before the window and a second inside it is not OPENED', { skip }, async () => {
  const f = await setup();
  const g = await grantRow(f, '-30 hours', '23 hours');
  await view(f, g, '-26 hours');
  await view(f, g, '-10 minutes');
  assert.deepEqual((await news(f)).filter((r) => r.data.event === 'OPENED'), []);
});

test('expired and revoked grants are ENDED with their view count', { skip }, async () => {
  const f = await setup();
  const expired = await grantRow(f, '-25 hours', '-1 hour');
  await view(f, expired, '-20 hours');
  await view(f, expired, '-19 hours');
  const revoked = await grantRow(f, '-3 hours', '20 hours', '-2 hours');
  const open = await grantRow(f, '-1 hour', '20 hours');
  const ended = (await news(f)).filter((r) => r.data.event === 'ENDED');
  assert.deepEqual(ended.map((r) => [r.dedupe_key, r.data]).sort(), [
    [`ended:${expired}`, { event: 'ENDED', revoked: false, views: 2 }],
    [`ended:${revoked}`, { event: 'ENDED', revoked: true, views: 0 }],
  ].sort());
  assert.ok(!ended.some((r) => r.dedupe_key === `ended:${open}`));
});

test('a grant replaced by a new grant is not ENDED', { skip }, async () => {
  const f = await setup();
  const first = await call('support_owner_grant', [f.ownerId, f.tenantId, f.factoryId, '24h', null]);
  const second = await call('support_owner_grant', [f.ownerId, f.tenantId, f.factoryId, '24h', null]);
  const ended = (id) => rows("SELECT 1 FROM sobatnira.whatsapp_platform_news($1, now() - interval '1 day') WHERE dedupe_key = $2", [f.factoryId, `ended:${id}`]);
  assert.equal((await ended(first.grantId)).length, 0);
  // Once the second grant lapses it ends normally; the first one is still not reported.
  await client.query("UPDATE sobatnira.support_access_grants SET revoked_at = now() - interval '2 hours' WHERE id = $1", [first.grantId]);
  await client.query("UPDATE sobatnira.support_access_grants SET starts_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' WHERE id = $1", [second.grantId]);
  assert.deepEqual((await news(f)).map((r) => r.dedupe_key), [`ended:${second.grantId}`]);
  assert.equal((await ended(first.grantId)).length, 0);
});

test('rows before p_since and of other factories are left out', { skip }, async () => {
  const f = await setup('A');
  const other = await setup('B');
  await alertRow(f, 'NOTE', 80, 8, 10, '-2 days');
  await alertRow(f, 'AI_REPORT', 100, 5, 5);
  await alertRow(other, 'NOTE', 80, 8, 10);
  await grantRow(f, '-4 days', '-3 days');
  assert.deepEqual((await news(f)).map((r) => r.dedupe_key), ['2026-12-01:AI_REPORT:100']);
  assert.equal((await news(f, '1 minute')).length, 0);
});

test('whatsapp_news accepts QUOTA and SUPPORT and whatsapp_links.muted accepts them', { skip }, async () => {
  const f = await setup();
  for (const kind of ['QUOTA', 'SUPPORT']) {
    await client.query('INSERT INTO sobatnira.whatsapp_news(tenant_id, factory_id, kind, dedupe_key, data, occurred_at) VALUES ($1, $2, $3, $3, $4, now())',
      [f.tenantId, f.factoryId, kind, '{}']);
  }
  await client.query(
    "INSERT INTO sobatnira.whatsapp_links(tenant_id, factory_id, user_id, phone_digest, phone_sealed, code_digest, code_expires_at, muted) VALUES ($1, $2, $3, $4, 'x', $4, now(), ARRAY['QUOTA','SUPPORT'])",
    [f.tenantId, f.factoryId, f.ownerId, 'a'.repeat(64)]);
});

test('anon and authenticated cannot execute the function', { skip }, async () => {
  for (const role of ['anon', 'authenticated']) {
    assert.equal((await rows("SELECT has_function_privilege($1, 'sobatnira.whatsapp_platform_news(uuid,timestamptz)', 'EXECUTE') ok", [role]))[0].ok, false);
  }
});
