const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test, before, after, beforeEach, afterEach } = require('node:test');
const { Client } = require('pg');
const { loadConfiguration } = require('../../dist/config/backend.config');
const { postgresClientOptions } = require('../../dist/database/postgres.config');
const { Database } = require('../../dist/documents/database');

const config = loadConfiguration();
const skip = !config.postgres && 'DATABASE_URL is required for this explicit integration test';
const HEX = 'a'.repeat(64);
let client;
let adminId;
const rows = async (sql, values) => (await client.query(sql, values)).rows;
const call = async (fn, args) => (await rows(`SELECT sobatnira.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) AS j`, args))[0].j;
// Every write function starts with (actor, key, hash); a fresh key and hash unless the test pins them.
const write = (fn, args, key = randomUUID(), hash = 'h') => call(fn, [adminId, key, hash, ...args]);
const user = async () => {
  const id = randomUUID();
  await client.query("INSERT INTO auth.users(id, aud, role, email, created_at, updated_at) VALUES ($1, 'authenticated', 'authenticated', $2, now(), now())", [id, `synthetic-${id}@example.invalid`]);
  return id;
};
const count = async (sql, values) => Number((await rows(sql, values))[0].n);
const audit = (action) => count('SELECT count(*) n FROM sobatnira.platform_audit_events WHERE action=$1', [action]);
const tenantAndFactory = async () => {
  const { tenantId } = await write('platform_create_tenant', ['Tenant Uji', null]);
  const { factoryId } = await write('platform_create_factory', [tenantId, 'Pabrik Uji', null]);
  return { tenantId, factoryId };
};
const review = async (factoryId, userId) => (await rows('SELECT role, active FROM review_memberships WHERE factory_id=$1 AND user_id=$2', [factoryId, userId]))[0];
const fm = async (factoryId, userId) => (await rows('SELECT role, is_active FROM sobatnira.factory_memberships WHERE factory_id=$1 AND user_id=$2', [factoryId, userId]))[0];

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

test('create tenant twice with the same key returns the same tenantId and one audit row', { skip }, async () => {
  const key = randomUUID();
  const a = await write('platform_create_tenant', ['Tenant A', 'baru'], key, 'h1');
  const b = await write('platform_create_tenant', ['Tenant A', 'baru'], key, 'h1');
  assert.equal(a.ok, true);
  assert.deepEqual(b, a);
  assert.equal(await count('SELECT count(*) n FROM sobatnira.tenants WHERE id=$1', [a.tenantId]), 1);
  assert.equal(await audit('TENANT_CREATED'), 1);
});

test('same key with another name returns KEY_REUSED', { skip }, async () => {
  const key = randomUUID();
  await write('platform_create_tenant', ['Tenant A', null], key, 'h1');
  assert.deepEqual(await write('platform_create_tenant', ['Tenant B', null], key, 'h2'), { error: 'KEY_REUSED' });
  assert.equal(await audit('TENANT_CREATED'), 1);
});

test('create factory under a missing tenant returns TENANT_NOT_FOUND and writes nothing', { skip }, async () => {
  const r = await write('platform_create_factory', [randomUUID(), 'Pabrik', null]);
  assert.deepEqual(r, { error: 'TENANT_NOT_FOUND' });
  assert.equal(await count('SELECT count(*) n FROM sobatnira.factories'), 0);
  assert.equal(await audit('FACTORY_CREATED'), 0);
});

test('a failed call (TENANT_NOT_FOUND) stores no platform_requests row, so the same key succeeds after the tenant exists', { skip }, async () => {
  const key = randomUUID();
  const tenantId = randomUUID();
  assert.deepEqual(await write('platform_create_factory', [tenantId, 'Pabrik', null], key), { error: 'TENANT_NOT_FOUND' });
  assert.equal(await count('SELECT count(*) n FROM sobatnira.platform_requests WHERE idempotency_key=$1', [key]), 0);
  await client.query("INSERT INTO sobatnira.tenants(id, name) VALUES ($1, 'Ada')", [tenantId]);
  const r = await write('platform_create_factory', [tenantId, 'Pabrik', null], key);
  assert.equal(r.ok, true);
});

test('suspend then suspend again: second call changed=false, one TENANT_SUSPENDED audit row', { skip }, async () => {
  const { tenantId, factoryId } = await tenantAndFactory();
  const a = await write('platform_set_tenant_active', [tenantId, false, 'tunggakan']);
  const b = await write('platform_set_tenant_active', [tenantId, false, 'tunggakan']);
  assert.deepEqual([a.changed, a.isActive, b.changed, b.isActive], [true, false, false, false]);
  assert.equal(await audit('TENANT_SUSPENDED'), 1);
  assert.deepEqual(await write('platform_set_tenant_active', [randomUUID(), false, 'x']), { error: 'TENANT_NOT_FOUND' });
  const f = await write('platform_set_factory_active', [factoryId, false, 'x']);
  assert.equal(f.changed, true);
  assert.equal((await write('platform_set_factory_active', [factoryId, true, null])).isActive, true);
  assert.equal(await audit('FACTORY_ACTIVATED'), 1);
  assert.deepEqual(await write('platform_set_factory_active', [randomUUID(), false, 'x']), { error: 'FACTORY_NOT_FOUND' });
});

test('add owner fills tenant_memberships, factory_memberships role owner and review_memberships role OWNER active', { skip }, async () => {
  const { tenantId, factoryId } = await tenantAndFactory();
  const u = await user();
  const r = await write('platform_add_member', [factoryId, u, 'owner', true, null]);
  assert.deepEqual(r, { ok: true, userId: u, role: 'owner', isActive: true, changed: true });
  assert.equal(await count('SELECT count(*) n FROM sobatnira.tenant_memberships WHERE tenant_id=$1 AND user_id=$2 AND is_active', [tenantId, u]), 1);
  assert.deepEqual(await fm(factoryId, u), { role: 'owner', is_active: true });
  assert.deepEqual(await review(factoryId, u), { role: 'OWNER', active: true });
  const [a] = await rows("SELECT metadata FROM sobatnira.platform_audit_events WHERE action='MEMBER_ADDED'");
  assert.deepEqual(a.metadata, { userId: u, role: 'owner', invited: true });
});

test('add member twice with different keys: second changed=false', { skip }, async () => {
  const { factoryId } = await tenantAndFactory();
  const u = await user();
  assert.equal((await write('platform_add_member', [factoryId, u, 'admin', false, null])).changed, true);
  assert.equal((await write('platform_add_member', [factoryId, u, 'admin', false, null])).changed, false);
  assert.equal(await audit('MEMBER_ADDED'), 1);
});

test('re-inviting an active member repairs a missing review membership and audits once', { skip }, async () => {
  const { factoryId } = await tenantAndFactory();
  const u = await user();
  await write('platform_add_member', [factoryId, u, 'admin', false, null]);
  await client.query('DELETE FROM review_memberships WHERE factory_id=$1 AND user_id=$2', [factoryId, u]);
  assert.equal((await write('platform_add_member', [factoryId, u, 'admin', false, null])).changed, true);
  assert.deepEqual(await review(factoryId, u), { role: 'ADMIN', active: true });
  assert.equal(await audit('MEMBER_ADDED'), 2);
  assert.equal((await write('platform_add_member', [factoryId, u, 'admin', false, null])).changed, false);
  assert.equal(await audit('MEMBER_ADDED'), 2);
});

test('add admin to a user that is owner of that factory returns ROLE_CONFLICT', { skip }, async () => {
  const { factoryId } = await tenantAndFactory();
  const u = await user();
  await write('platform_add_member', [factoryId, u, 'owner', false, null]);
  assert.deepEqual(await write('platform_add_member', [factoryId, u, 'admin', false, null]), { error: 'ROLE_CONFLICT' });
  assert.deepEqual(await fm(factoryId, u), { role: 'owner', is_active: true });
});

test('add member for a platform admin user returns PLATFORM_ADMIN', { skip }, async () => {
  const { factoryId } = await tenantAndFactory();
  assert.deepEqual(await write('platform_add_member', [factoryId, adminId, 'admin', false, null]), { error: 'PLATFORM_ADMIN' });
  assert.deepEqual(await write('platform_add_member', [randomUUID(), await user(), 'admin', false, null]), { error: 'FACTORY_NOT_FOUND' });
});

test('add member whose factory membership is inactive returns MEMBER_INACTIVE', { skip }, async () => {
  const { factoryId } = await tenantAndFactory();
  const u = await user();
  await write('platform_add_member', [factoryId, u, 'admin', false, null]);
  await write('platform_set_member_active', [factoryId, u, false, 'keluar']);
  assert.deepEqual(await write('platform_add_member', [factoryId, u, 'admin', false, null]), { error: 'MEMBER_INACTIVE' });
});

test('deactivate member sets factory and review membership inactive, revokes owner_agent_sessions and whatsapp_links, deletes review_push_installations', { skip }, async () => {
  const { tenantId, factoryId } = await tenantAndFactory();
  const u = await user();
  await write('platform_add_member', [factoryId, u, 'owner', false, null]);
  await client.query(`INSERT INTO sobatnira.whatsapp_links(id, tenant_id, factory_id, user_id, phone_digest, phone_sealed,
    code_digest, code_expires_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, 'synthetic', $4, now())`, [tenantId, factoryId, u, HEX]);
  await client.query(`INSERT INTO sobatnira.owner_agent_sessions(tenant_id, factory_id, user_id, phone_digest, code_digest, expires_at)
    VALUES ($1, $2, $3, $4, $4, now() + interval '1 day')`, [tenantId, factoryId, u, HEX]);
  const hasPush = (await rows("SELECT to_regclass('public.review_push_installations') IS NOT NULL e"))[0].e;
  if (hasPush) {
    await client.query('INSERT INTO public.review_push_installations(installation_id, user_id, factory_id, registration_id) VALUES ($1, $2, $3, $4)',
      ['a'.repeat(22), u, factoryId, randomUUID()]);
  }
  const r = await write('platform_set_member_active', [factoryId, u, false, 'keluar']);
  assert.deepEqual(r, { ok: true, userId: u, role: 'owner', isActive: false, changed: true });
  assert.equal((await fm(factoryId, u)).is_active, false);
  assert.equal((await review(factoryId, u)).active, false);
  assert.equal(await count('SELECT count(*) n FROM sobatnira.whatsapp_links WHERE user_id=$1 AND revoked_at IS NULL', [u]), 0);
  assert.equal(await count('SELECT count(*) n FROM sobatnira.owner_agent_sessions WHERE user_id=$1 AND revoked_at IS NULL', [u]), 0);
  if (hasPush) assert.equal(await count('SELECT count(*) n FROM public.review_push_installations WHERE user_id=$1', [u]), 0);
  assert.equal(await audit('MEMBER_DEACTIVATED'), 1);
  assert.deepEqual(await write('platform_set_member_active', [factoryId, randomUUID(), false, 'x']), { error: 'MEMBER_NOT_FOUND' });
});

test('activate member restores factory, tenant and review membership', { skip }, async () => {
  const { tenantId, factoryId } = await tenantAndFactory();
  const u = await user();
  await write('platform_add_member', [factoryId, u, 'admin', false, null]);
  await write('platform_set_member_active', [factoryId, u, false, 'keluar']);
  await client.query('UPDATE sobatnira.tenant_memberships SET is_active=false WHERE user_id=$1', [u]);
  const r = await write('platform_set_member_active', [factoryId, u, true, null]);
  assert.deepEqual([r.changed, r.isActive, r.role], [true, true, 'admin']);
  assert.equal((await fm(factoryId, u)).is_active, true);
  assert.equal(await count('SELECT count(*) n FROM sobatnira.tenant_memberships WHERE tenant_id=$1 AND user_id=$2 AND is_active', [tenantId, u]), 1);
  assert.deepEqual(await review(factoryId, u), { role: 'ADMIN', active: true });
  assert.equal(await audit('MEMBER_ACTIVATED'), 1);
});

test('lookup and auth user finder', { skip }, async () => {
  const key = randomUUID();
  assert.equal(await call('platform_request_lookup', [key, adminId, 'a', 'h']), null);
  const a = await write('platform_create_tenant', ['T', null], key, 'h');
  const [{ email }] = await rows('SELECT email FROM auth.users WHERE id=$1', [adminId]);
  assert.deepEqual(await call('platform_request_lookup', [key, adminId, 'platform_create_tenant', 'h']), a);
  assert.deepEqual(await call('platform_request_lookup', [key, adminId, 'platform_create_tenant', 'x']), { error: 'KEY_REUSED' });
  const found = await rows('SELECT id FROM sobatnira.platform_find_auth_user($1)', [`  ${email.toUpperCase()} `]);
  assert.deepEqual(found, [{ id: adminId }]);
});

test('anon and authenticated have no EXECUTE on any new function', { skip }, async () => {
  const fns = (await rows(`SELECT p.oid::regprocedure::text fn FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='sobatnira' AND (p.proname LIKE 'platform\\_request\\_%' OR p.proname IN ('platform_find_auth_user',
    'platform_create_tenant','platform_create_factory','platform_set_tenant_active','platform_set_factory_active',
    'platform_add_member','platform_set_member_active'))`)).map((r) => r.fn);
  assert.equal(fns.length, 10);
  const app = (await rows("SELECT to_regrole('sobatnira_app') IS NOT NULL AS e"))[0].e;
  for (const fn of fns) {
    const can = async (role) => (await rows('SELECT has_function_privilege($1, $2, $3) a', [role, fn, 'EXECUTE']))[0].a;
    assert.equal(await can('anon'), false, fn);
    assert.equal(await can('authenticated'), false, fn);
    if (app) assert.equal(await can('sobatnira_app'), !/platform_request_(replay|remember)/.test(fn), fn);
  }
});
