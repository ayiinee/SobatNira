const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const { Client } = require('pg');
const { loadConfiguration } = require('../../dist/config/backend.config');
const { postgresClientOptions } = require('../../dist/database/postgres.config');
const { PlatformRepository } = require('../../dist/platform/platform.repository');

test('PostgreSQL gates platform access and records audit events', async () => {
  const config = loadConfiguration();
  assert.ok(config.postgres, 'DATABASE_URL is required for this explicit integration test');
  const client = new Client(postgresClientOptions(config));
  client.on('error', () => {});
  const repository = new PlatformRepository({ query: (sql, values) => client.query(sql, values) });
  const [tenant, factory, superadmin, member, stranger] = Array.from({ length: 5 }, () => randomUUID());
  try {
    await client.connect();
    await client.query('BEGIN');
    // Synthetic Auth rows stay uncommitted and are always rolled back.
    for (const id of [superadmin, member, stranger]) {
      await client.query(`INSERT INTO auth.users(id, aud, role, email, created_at, updated_at)
        VALUES ($1, 'authenticated', 'authenticated', $2, now(), now())`, [id, `synthetic-${id}@example.invalid`]);
    }
    await client.query("INSERT INTO sobatnira.tenants(id, name) VALUES ($1, 'Synthetic Platform')", [tenant]);
    await client.query("INSERT INTO sobatnira.factories(id, tenant_id, name) VALUES ($1, $2, 'Synthetic Factory')", [factory, tenant]);
    await client.query('INSERT INTO sobatnira.tenant_memberships(tenant_id, user_id) VALUES ($1, $2)', [tenant, member]);
    await client.query(`INSERT INTO sobatnira.factory_memberships(tenant_id, factory_id, user_id, role)
      VALUES ($1, $2, $3, 'admin')`, [tenant, factory, member]);
    await client.query('INSERT INTO sobatnira.platform_admins(user_id) VALUES ($1), ($2)', [superadmin, member]);

    assert.deepEqual(await repository.findPlatformAccess(superadmin), { userId: superadmin, role: 'superadmin' });
    assert.equal(await repository.findPlatformAccess(member), undefined, 'active factory membership excludes platform access');
    assert.equal(await repository.findPlatformAccess(stranger), undefined);

    await client.query('UPDATE sobatnira.factory_memberships SET is_active = false WHERE user_id = $1', [member]);
    assert.equal((await repository.findPlatformAccess(member))?.role, 'superadmin', 'inactive membership does not exclude');
    await client.query('UPDATE sobatnira.factory_memberships SET is_active = true WHERE user_id = $1', [member]);

    await repository.recordAudit({ actorUserId: superadmin, action: 'platform.test' });
    await repository.recordAudit({ actorUserId: superadmin, action: 'platform.target', targetTenantId: tenant,
      targetFactoryId: factory, reason: 'synthetic', metadata: { a: 1 } });
    const audit = await client.query('SELECT action, metadata FROM sobatnira.platform_audit_events ORDER BY id');
    assert.equal(audit.rows.length, 2);
    assert.deepEqual(audit.rows[1].metadata, { a: 1 });

    await client.query('SAVEPOINT empty_action');
    await assert.rejects(repository.recordAudit({ actorUserId: superadmin, action: '  ' }), (error) => error.code === '23514');
    await client.query('ROLLBACK TO SAVEPOINT empty_action');

    await client.query('UPDATE sobatnira.platform_admins SET is_active = false WHERE user_id = $1', [superadmin]);
    assert.equal(await repository.findPlatformAccess(superadmin), undefined);

    for (const role of ['anon', 'authenticated']) {
      for (const table of ['platform_admins', 'platform_audit_events']) {
        const privilege = await client.query('SELECT has_table_privilege($1, $2, $3) AS allowed',
          [role, `sobatnira.${table}`, 'SELECT']);
        assert.equal(privilege.rows[0].allowed, false, `${role} ${table}`);
      }
    }
    const rls = await client.query(`SELECT rowsecurity FROM pg_tables WHERE schemaname = 'sobatnira'
      AND tablename IN ('platform_admins', 'platform_audit_events')`);
    assert.equal(rls.rows.length, 2);
    assert.ok(rls.rows.every((row) => row.rowsecurity));
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    await client.end();
  }
});
