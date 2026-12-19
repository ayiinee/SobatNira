const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const { Client } = require('pg');
const { loadConfiguration } = require('../../dist/config/backend.config');
const { postgresClientOptions } = require('../../dist/database/postgres.config');
const { Database } = require('../../dist/documents/database');

test('platform read model lists tenants, factory users and audit without content', async () => {
  const config = loadConfiguration();
  assert.ok(config.postgres, 'DATABASE_URL is required for this explicit integration test');
  // The fixture writes synthetic auth.users rows, so it must never reach a shared or remote database.
  assert.ok(['127.0.0.1', '[::1]', 'localhost'].includes(new URL(config.postgres.url).hostname),
    'Use a disposable loopback PostgreSQL server');
  const db = new Database();
  try { await db.migrate(); } finally { await db.onModuleDestroy(); }
  const client = new Client(postgresClientOptions(config));
  client.on('error', () => {});
  const q = async (sql, values) => (await client.query(sql, values)).rows;
  const [tA, tB, F1, F2, adminId, ownerId, superadmin, operatorId, message, media, document, submission, revision] =
    Array.from({ length: 13 }, () => randomUUID());
  const OPERATOR_PHONE = '+628123456789';
  const runtimeRole = 'synthetic_platform_read_' + randomUUID().replaceAll('-', '');
  try {
    await client.connect();
    await client.query('BEGIN');
    for (const id of [adminId, ownerId, superadmin]) {
      await client.query(`INSERT INTO auth.users(id, aud, role, email, created_at, updated_at)
        VALUES ($1, 'authenticated', 'authenticated', $2, now(), now())`, [id, `synthetic-${id}@example.invalid`]);
    }
    await client.query("INSERT INTO sobatnira.tenants(id, name, created_at) VALUES ($1, 'A', '2026-11-01'), ($2, 'B', '2026-11-05')", [tA, tB]);
    await client.query("INSERT INTO sobatnira.factories(id, tenant_id, name) VALUES ($1, $3, 'F1'), ($2, $3, 'F2')", [F1, F2, tA]);
    for (const u of [adminId, ownerId]) await client.query('INSERT INTO sobatnira.tenant_memberships(tenant_id, user_id) VALUES ($1, $2)', [tA, u]);
    await client.query(`INSERT INTO sobatnira.factory_memberships(tenant_id, factory_id, user_id, role)
      VALUES ($1, $2, $3, 'admin'), ($1, $2, $4, 'owner')`, [tA, F1, adminId, ownerId]);
    await client.query('INSERT INTO sobatnira.platform_admins(user_id) VALUES ($1)', [superadmin]);
    await client.query('SELECT sobatnira.record_platform_audit($1, $2, $3, NULL, NULL, $4)', [superadmin, 'platform.test', tA, { a: 1 }]);
    await client.query('SELECT sobatnira.record_platform_audit($1, $2, NULL, NULL, NULL, NULL)', [superadmin, 'platform.other']);

    await client.query("INSERT INTO review_memberships(user_id, factory_id, role) VALUES ($1, $2, 'ADMIN')", [adminId, F1]);
    await client.query("INSERT INTO operator_contacts(id, factory_id, display_name, phone_e164) VALUES ($1, $2, 'Op', $3)", [operatorId, F1, OPERATOR_PHONE]);
    await client.query("INSERT INTO whatsapp_inbound_messages(id, operator_id, provider_message_id, event, fingerprint) VALUES ($1::uuid, $2, $1::text, '{}', 'synthetic')", [message, operatorId]);
    await client.query("INSERT INTO media_assets(id, factory_id, object_key, mime_type, size_bytes, sha256) VALUES ($1::uuid, $2, $1::text, 'image/png', 1, 'synthetic')", [media, F1]);
    await client.query("INSERT INTO source_documents(id, factory_id, document_type) VALUES ($1, $2, 'PRODUCTION_NOTE')", [document, F1]);
    await client.query('INSERT INTO document_submissions(id, document_id, inbound_message_id, media_asset_id) VALUES ($1, $2, $3, $4)', [submission, document, message, media]);
    await client.query("INSERT INTO document_revisions(id, document_id, submission_id, version, extraction) VALUES ($1, $2, $3, 1, '{}')", [revision, document, submission]);
    await client.query("INSERT INTO document_approvals(document_id, revision_id, user_id, approved_at) VALUES ($1, $2, $3, '2026-11-02T03:00:00Z')", [document, revision, adminId]);

    const tenants = await q('SELECT * FROM sobatnira.platform_tenants(NULL,NULL,50) WHERE id = ANY($1)', [[tA, tB]]);
    assert.deepEqual(tenants.map((t) => t.name), ['B', 'A']); // created_at DESC
    assert.deepEqual(tenants[0].factories, []);
    assert.equal(tenants[0].last_approved_at, null);
    const f1 = tenants[1].factories.find((f) => f.id === F1);
    assert.equal(new Date(f1.lastApprovedAt).toISOString(), '2026-11-02T03:00:00.000Z');
    assert.equal(tenants[1].factories.find((f) => f.id === F2).lastApprovedAt, null);
    assert.equal(new Date(tenants[1].last_approved_at).toISOString(), '2026-11-02T03:00:00.000Z');
    // Health per factory: owner has no review access yet, and the only approval is older than the threshold.
    assert.equal(f1.inactive, true);
    assert.equal(f1.accessMismatches, 1);
    assert.equal(tenants[1].factories.find((f) => f.id === F2).accessMismatches, 0);
    await client.query("INSERT INTO review_memberships(user_id, factory_id, role) VALUES ($1, $2, 'OWNER')", [ownerId, F1]);
    await client.query('UPDATE document_approvals SET approved_at = now() WHERE document_id = $1', [document]);
    const healthy = (await q('SELECT * FROM sobatnira.platform_tenant($1)', [tA]))[0].factories.find((f) => f.id === F1);
    assert.equal(healthy.inactive, false);
    assert.equal(healthy.accessMismatches, 0);
    await client.query('DELETE FROM review_memberships WHERE user_id = $1 AND factory_id = $2', [ownerId, F1]);
    await client.query("UPDATE document_approvals SET approved_at = '2026-11-02T03:00:00Z' WHERE document_id = $1", [document]);

    const page = await q('SELECT * FROM sobatnira.platform_tenants($1,$2,1)', [tenants[0].created_at, tenants[0].id]);
    assert.deepEqual(page.map((t) => t.name), ['A']);
    assert.equal((await q('SELECT * FROM sobatnira.platform_tenants(NULL,NULL,0)')).length, 1, 'limit clamps to >= 1');
    const one = await q('SELECT * FROM sobatnira.platform_tenant($1)', [tA]);
    assert.equal(one[0].member_count, 2);

    const users = await q('SELECT * FROM sobatnira.platform_factory_users($1)', [F1]);
    assert.equal(users.find((u) => u.role === 'owner').mismatch, true); // active in API, no review access
    assert.equal(users.find((u) => u.role === 'admin').mismatch, false);
    const op = users.find((u) => u.kind === 'operator');
    assert.match(op.display, /\(\+62•••6789\)$/);
    assert.ok(op.last_activity_at, 'operator activity comes from inbound messages');
    assert.ok(!JSON.stringify(users).includes(OPERATOR_PHONE));

    const audit = await q('SELECT * FROM sobatnira.platform_audit(NULL,NULL,NULL,NULL,50)');
    assert.deepEqual(audit.map((a) => a.action), ['platform.other', 'platform.test']);
    assert.match(audit[1].actor_email, /^synthetic-/);
    assert.equal((await q('SELECT * FROM sobatnira.platform_audit($1,NULL,NULL,NULL,50)', [tA])).length, 1);
    assert.equal((await q('SELECT * FROM sobatnira.platform_audit(NULL,NULL,NULL,$1,50)', [audit[0].id])).length, 1);

    assert.equal((await q("SELECT sobatnira.platform_setting_int('inactive_factory_days') v"))[0].v, 3);
    assert.equal((await q("SELECT sobatnira.platform_setting_int('photos_per_note_alarm') v"))[0].v, 4);
    assert.equal((await q("SELECT sobatnira.platform_setting_int('stuck_job_minutes') v"))[0].v, 15);

    // Runtime role: EXECUTE on the functions only, no table privilege.
    await client.query(`CREATE ROLE ${runtimeRole} NOLOGIN`);
    await client.query(`GRANT USAGE ON SCHEMA sobatnira TO ${runtimeRole}`);
    await client.query(`GRANT EXECUTE ON FUNCTION sobatnira.platform_tenants(timestamptz,uuid,int),
      sobatnira.platform_setting_int(text) TO ${runtimeRole}`);
    await client.query(`SET LOCAL ROLE ${runtimeRole}`);
    assert.equal((await q('SELECT count(*)::int n FROM sobatnira.platform_tenants(NULL,NULL,50) WHERE id = ANY($1)', [[tA, tB]]))[0].n, 2);
    await client.query('SAVEPOINT direct');
    await assert.rejects(q('SELECT * FROM sobatnira.platform_settings'), (e) => e.code === '42501');
    await client.query('ROLLBACK TO SAVEPOINT direct');
    await client.query('RESET ROLE');

    for (const role of ['anon', 'authenticated']) {
      for (const fn of ['platform_tenants(timestamptz,uuid,int)', 'platform_tenant(uuid)', 'platform_factory_users(uuid)',
        'platform_audit(uuid,timestamptz,timestamptz,bigint,int)', 'platform_setting_int(text)']) {
        assert.equal((await q('SELECT has_function_privilege($1, $2, $3) a', [role, 'sobatnira.' + fn, 'EXECUTE']))[0].a, false, role + fn);
      }
    }
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    await client.end();
  }
});
