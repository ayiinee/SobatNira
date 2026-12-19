const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const { Client } = require('pg');
const { loadConfiguration } = require('../../dist/config/backend.config');
const { postgresClientOptions } = require('../../dist/database/postgres.config');
const { seedStaging, STAGING_IDS } = require('../../scripts/seed-staging.cjs');
const { resetTransactions, KEEP_TABLES } = require('../../scripts/staging-reset.cjs');
const { stagingReadiness } = require('../../scripts/staging-check.cjs');

// TRUNCATE runs inside the test transaction and is rolled back; use a disposable, migrated loopback database.
async function inRollback(work) {
  const config = loadConfiguration();
  assert.ok(config.postgres, 'DATABASE_URL is required for this explicit integration test');
  assert.ok(['127.0.0.1', '[::1]', 'localhost'].includes(new URL(config.postgres.url).hostname),
    'Use a disposable loopback PostgreSQL server');
  const client = new Client(postgresClientOptions(config));
  client.on('error', () => {});
  await client.connect();
  try {
    await client.query('BEGIN');
    const users = { admin: randomUUID(), owner: randomUUID(), superadmin: randomUUID() };
    for (const id of Object.values(users)) {
      await client.query(`INSERT INTO auth.users(id, aud, role, email, created_at, updated_at)
        VALUES ($1, 'authenticated', 'authenticated', $2, now(), now())`, [id, `synthetic-${id}@example.invalid`]);
    }
    await seedStaging(client, { users });
    await work(client, users);
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    await client.end();
  }
}

const byName = (report) => Object.fromEntries(report.checks.map((c) => [c.name, c.ok]));
const n = async (client, sql, values) => Number((await client.query(sql, values)).rows[0].n);

test('reset empties transactions and keeps identities and masters', async () => {
  await inRollback(async (client, users) => {
    await client.query(`INSERT INTO sobatnira.lots(id, tenant_id, factory_id, supplier_id, display_code, received_at)
      VALUES ($1, $2, $3, $4, 'STG-UJI-001', now())`, [randomUUID(), STAGING_IDS.tenant, STAGING_IDS.factory, STAGING_IDS.suppliers[0]]);
    await client.query("SELECT sobatnira.record_platform_audit($1, 'platform.test', $2, NULL, NULL, NULL)", [users.superadmin, STAGING_IDS.tenant]);
    assert.equal(byName(await stagingReadiness(client))['Transaksi kosong'], false);

    const truncated = await resetTransactions(client);
    assert.ok(truncated.includes('sobatnira.lots'));
    assert.ok(truncated.every((table) => !KEEP_TABLES.includes(table)));
    assert.equal(await n(client, 'SELECT count(*) n FROM sobatnira.lots'), 0);
    assert.equal(await n(client, 'SELECT count(*) n FROM sobatnira.platform_audit_events'), 0);
    assert.equal(await n(client, 'SELECT count(*) n FROM sobatnira.factory_memberships WHERE factory_id=$1', [STAGING_IDS.factory]), 2);
    assert.equal(await n(client, 'SELECT count(*) n FROM sobatnira.suppliers WHERE tenant_id=$1', [STAGING_IDS.tenant]), 2);

    const checks = byName(await stagingReadiness(client));
    // Account and single-tenant checks depend on real seeded Auth users and a fresh database.
    for (const name of ['Pabrik demo aktif', 'Akses admin dan owner sinkron', 'Superadmin aktif dan bukan anggota pabrik',
      'Langganan aktif', 'Master data lengkap', 'Transaksi kosong']) assert.equal(checks[name], true, name);
  });
});

test('readiness fails when review access drifts from the factory role', async () => {
  await inRollback(async (client, users) => {
    await client.query('UPDATE review_memberships SET active=false WHERE user_id=$1', [users.admin]);
    assert.equal(byName(await stagingReadiness(client))['Akses admin dan owner sinkron'], false);
  });
});
