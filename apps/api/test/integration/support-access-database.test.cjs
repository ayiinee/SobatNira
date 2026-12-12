const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test, before, after, beforeEach, afterEach } = require('node:test');
const { Client } = require('pg');
const { loadConfiguration } = require('../../dist/config/backend.config');
const { postgresClientOptions } = require('../../dist/database/postgres.config');
const { Database } = require('../../dist/documents/database');
const { PLATFORM_ERRORS } = require('../../dist/platform/platform-write');

const config = loadConfiguration();
const skip = !config.postgres && 'DATABASE_URL is required for this explicit integration test';
let client;
let adminId;
const rows = async (sql, values) => (await client.query(sql, values)).rows;
const call = async (fn, args) => (await rows(`SELECT sobatnira.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) AS j`, args))[0].j;
const write = (fn, args, key = randomUUID(), hash = 'h') => call(fn, [adminId, key, hash, ...args]);
const views = async () => Number((await rows("SELECT count(*) n FROM sobatnira.platform_audit_events WHERE action='support.view'"))[0].n);
const user = async () => {
  const id = randomUUID();
  await client.query("INSERT INTO auth.users(id, aud, role, email, created_at, updated_at) VALUES ($1, 'authenticated', 'authenticated', $2, now(), now())",
    [id, `synthetic-${id}@example.invalid`]);
  return id;
};

// A tenant with one factory, an active owner and an active admin.
const setup = async () => {
  const { tenantId } = await write('platform_create_tenant', ['Tenant Support', null]);
  const { factoryId } = await write('platform_create_factory', [tenantId, 'Pabrik Support', null]);
  const ownerId = await user();
  const memberId = await user();
  assert.equal((await write('platform_add_member', [factoryId, ownerId, 'owner', false, null])).ok, true);
  assert.equal((await write('platform_add_member', [factoryId, memberId, 'admin', false, null])).ok, true);
  return { tenantId, factoryId, ownerId, memberId };
};
const grant = (f, duration = '24h', request = null, by = f.ownerId) => call('support_owner_grant', [by, f.tenantId, f.factoryId, duration, request]);
const open = (f, source = 'notes', ref = null) => call('support_open', [adminId, f.factoryId, source, ref]);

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

test('owner grant opens support access once per read and records support.view', { skip }, async () => {
  const f = await setup();
  assert.equal(await open(f), null);
  assert.equal(await views(), 0);
  const g = await grant(f, '7d');
  assert.equal(g.ok, true);
  const o = await open(f, 'note', 'task-1');
  assert.equal(o.ownerId, f.ownerId);
  assert.equal(o.tenantId, f.tenantId);
  assert.equal(o.grantId, g.grantId);
  const [audit] = await rows("SELECT actor_user_id, target_factory_id, metadata FROM sobatnira.platform_audit_events WHERE action='support.view'");
  assert.equal(audit.actor_user_id, adminId);
  assert.equal(audit.target_factory_id, f.factoryId);
  assert.deepEqual(audit.metadata, { source: 'note', ref: 'task-1', grantId: g.grantId });
  const hours = (await rows('SELECT extract(epoch FROM expires_at - starts_at)/3600 h FROM sobatnira.support_access_grants WHERE id=$1', [g.grantId]))[0].h;
  assert.equal(Number(hours), 168);
});

test('revoked, expired or missing grants close access without audit', { skip }, async () => {
  const f = await setup();
  const g = await grant(f);
  assert.deepEqual(await call('support_owner_revoke', [f.ownerId, f.tenantId, f.factoryId, g.grantId]), { ok: true, changed: true });
  assert.deepEqual(await call('support_owner_revoke', [f.ownerId, f.tenantId, f.factoryId, g.grantId]), { ok: true, changed: false });
  assert.equal(await open(f), null);
  const g2 = await grant(f);
  await client.query("UPDATE sobatnira.support_access_grants SET starts_at=now()-interval '2 days', expires_at=now()-interval '1 second' WHERE id=$1", [g2.grantId]);
  assert.equal(await open(f), null);
  assert.equal(await call('support_open', [adminId, randomUUID(), 'notes', null]), null);
  assert.equal(await views(), 0);
  assert.equal((await call('support_owner_revoke', [f.ownerId, f.tenantId, f.factoryId, randomUUID()])).error, 'GRANT_NOT_FOUND');
});

test('a second grant ends the first, so one revoke closes access', { skip }, async () => {
  const f = await setup();
  const a = await grant(f);
  const b = await grant(f, '7d');
  const active = await rows('SELECT id FROM sobatnira.support_access_grants WHERE factory_id=$1 AND revoked_at IS NULL AND expires_at > now()', [f.factoryId]);
  assert.deepEqual(active.map((r) => r.id), [b.grantId]);
  assert.notEqual(a.grantId, b.grantId);
  await call('support_owner_revoke', [f.ownerId, f.tenantId, f.factoryId, b.grantId]);
  assert.equal(await open(f), null);
});

test('factory admins and other users are NOT_OWNER; a deactivated owner closes their grant', { skip }, async () => {
  const f = await setup();
  assert.equal((await grant(f, '24h', null, f.memberId)).error, 'NOT_OWNER');
  assert.equal((await grant(f, '24h', null, await user())).error, 'NOT_OWNER');
  const g = await grant(f);
  assert.equal((await call('support_owner_revoke', [f.memberId, f.tenantId, f.factoryId, g.grantId])).error, 'NOT_OWNER');
  assert.equal((await call('support_owner_state', [f.memberId, f.tenantId, f.factoryId])).error, 'NOT_OWNER');
  assert.equal((await call('support_owner_history', [f.memberId, f.tenantId, f.factoryId])).error, 'NOT_OWNER');
  const { requestId } = await write('platform_support_request', [f.factoryId, 'Bantu cek nota']);
  assert.equal((await call('support_owner_reject', [f.memberId, f.tenantId, f.factoryId, requestId])).error, 'NOT_OWNER');
  assert.equal((await call('support_owner_grant', [f.ownerId, randomUUID(), f.factoryId, '24h', null])).error, 'NOT_OWNER');
  assert.equal((await open(f)).ownerId, f.ownerId);
  await client.query('UPDATE sobatnira.factory_memberships SET is_active=false WHERE factory_id=$1 AND user_id=$2', [f.factoryId, f.ownerId]);
  assert.equal(await open(f), null);
  await client.query('UPDATE sobatnira.factory_memberships SET is_active=true WHERE factory_id=$1 AND user_id=$2', [f.factoryId, f.ownerId]);
  await client.query('UPDATE sobatnira.factories SET is_active=false WHERE id=$1', [f.factoryId]);
  assert.equal(await open(f), null);
});

test('requests: one pending per factory, idempotent, approved into a grant, rejected, expired after 72 hours', { skip }, async () => {
  const f = await setup();
  const key = randomUUID();
  const r = await write('platform_support_request', [f.factoryId, 'Bantu cek nota'], key);
  assert.equal(r.ok, true);
  assert.deepEqual(await write('platform_support_request', [f.factoryId, 'Bantu cek nota'], key), r);
  assert.equal((await write('platform_support_request', [f.factoryId, 'Lagi'])).error, 'REQUEST_PENDING');
  assert.equal((await write('platform_support_request', [randomUUID(), 'x'])).error, 'FACTORY_NOT_FOUND');
  assert.equal(Number((await rows("SELECT count(*) n FROM sobatnira.platform_audit_events WHERE action='SUPPORT_REQUESTED'"))[0].n), 1);
  const hours = (await rows('SELECT extract(epoch FROM expires_at - created_at)/3600 h FROM sobatnira.support_access_requests WHERE id=$1', [r.requestId]))[0].h;
  assert.equal(Number(hours), 72);

  const state = await call('support_owner_state', [f.ownerId, f.tenantId, f.factoryId]);
  assert.equal(state.active, null);
  assert.equal(state.requests.length, 1);
  assert.equal(state.requests[0].reason, 'Bantu cek nota');
  assert.match(state.requests[0].requestedBy, /@example\.invalid$/);

  const g = await grant(f, '24h', r.requestId);
  assert.equal(g.ok, true);
  assert.equal((await rows('SELECT request_id FROM sobatnira.support_access_grants WHERE id=$1', [g.grantId]))[0].request_id, r.requestId);
  assert.equal((await grant(f, '24h', r.requestId)).error, 'REQUEST_CLOSED');
  assert.equal((await grant(f, '24h', randomUUID())).error, 'REQUEST_NOT_FOUND');
  const status = await call('platform_support_status', [f.factoryId]);
  assert.equal(status.active.id, g.grantId);
  assert.equal(status.factoryName, 'Pabrik Support');
  assert.equal(status.tenantName, 'Tenant Support');
  assert.equal(status.requests[0].status, 'APPROVED');

  const r2 = await write('platform_support_request', [f.factoryId, 'Kedua']);
  assert.deepEqual(await call('support_owner_reject', [f.ownerId, f.tenantId, f.factoryId, r2.requestId]), { ok: true });
  assert.equal((await call('support_owner_reject', [f.ownerId, f.tenantId, f.factoryId, r2.requestId])).error, 'REQUEST_CLOSED');

  const r3 = await write('platform_support_request', [f.factoryId, 'Ketiga']);
  await client.query("UPDATE sobatnira.support_access_requests SET created_at=now()-interval '73 hours', expires_at=now()-interval '1 hour' WHERE id=$1", [r3.requestId]);
  assert.equal((await grant(f, '24h', r3.requestId)).error, 'REQUEST_CLOSED');
  assert.equal((await call('platform_support_status', [f.factoryId])).requests.find((x) => x.id === r3.requestId).status, 'EXPIRED');
  assert.equal((await call('support_owner_state', [f.ownerId, f.tenantId, f.factoryId])).requests.length, 0);
  // An expired request no longer blocks a new one.
  assert.equal((await write('platform_support_request', [f.factoryId, 'Keempat'])).ok, true);
});

test('owner history lists views with the superadmin email, grants and requests', { skip }, async () => {
  const f = await setup();
  await write('platform_support_request', [f.factoryId, 'Bantu cek']);
  const g = await grant(f);
  await open(f, 'photo', 'asset-1');
  await call('support_owner_revoke', [f.ownerId, f.tenantId, f.factoryId, g.grantId]);
  const { items } = await call('support_owner_history', [f.ownerId, f.tenantId, f.factoryId]);
  const kinds = items.map((i) => i.kind).sort();
  assert.deepEqual(kinds, ['GRANTED', 'REQUESTED', 'REVOKED', 'VIEWED']);
  const viewed = items.find((i) => i.kind === 'VIEWED');
  assert.equal(viewed.actor, `synthetic-${adminId}@example.invalid`);
  assert.equal(viewed.detail, 'photo');
  assert.ok(items.every((i, n) => n === 0 || items[n - 1].at >= i.at), 'newest first');
});

test('anon and authenticated have no EXECUTE on support functions; every error code is mapped', { skip }, async () => {
  const names = ['support_owner_grant', 'support_owner_revoke', 'support_owner_reject', 'support_owner_state', 'support_owner_history',
    'platform_support_request', 'platform_support_status', 'support_open'];
  const fns = await rows(`SELECT p.oid::regprocedure::text fn FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='sobatnira' AND p.proname = ANY($1)`, [names]);
  assert.equal(fns.length, names.length);
  const app = (await rows("SELECT to_regrole('sobatnira_app') IS NOT NULL AS e"))[0].e;
  for (const { fn } of fns) {
    const can = async (role) => (await rows('SELECT has_function_privilege($1, $2, $3) a', [role, fn, 'EXECUTE']))[0].a;
    assert.equal(await can('anon'), false, fn);
    assert.equal(await can('authenticated'), false, fn);
    if (app) assert.equal(await can('sobatnira_app'), true, fn);
  }
  for (const table of ['support_access_grants', 'support_access_requests']) {
    for (const role of ['anon', 'authenticated']) {
      assert.equal((await rows('SELECT has_table_privilege($1, $2, $3) a', [role, `sobatnira.${table}`, 'SELECT']))[0].a, false, table);
    }
  }
  for (const code of ['NOT_OWNER', 'GRANT_NOT_FOUND', 'REQUEST_NOT_FOUND', 'REQUEST_CLOSED', 'REQUEST_PENDING']) assert.ok(PLATFORM_ERRORS[code], code);
});
