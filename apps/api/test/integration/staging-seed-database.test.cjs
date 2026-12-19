const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const { Client } = require('pg');
const { loadConfiguration } = require('../../dist/config/backend.config');
const { postgresClientOptions } = require('../../dist/database/postgres.config');
const { seedStaging, STAGING_IDS } = require('../../scripts/seed-staging.cjs');

// Run against a disposable loopback database already migrated with db:migrate and db:migrate:ocr.
async function withSyntheticUsers(work) {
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
    await work(client, users);
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    await client.end();
  }
}

const count = async (client, sql, values = [STAGING_IDS.factory]) => Number((await client.query(sql, values)).rows[0].n);

test('staging seed is idempotent, in sync and has no transactions', async () => {
  await withSyntheticUsers(async (client, users) => {
    const snapshot = async () => Promise.all([
      count(client, 'SELECT count(*) n FROM sobatnira.factories WHERE id=$1'),
      count(client, 'SELECT count(*) n FROM sobatnira.factory_memberships WHERE factory_id=$1'),
      count(client, 'SELECT count(*) n FROM review_memberships WHERE factory_id=$1'),
      count(client, 'SELECT count(*) n FROM sobatnira.suppliers WHERE tenant_id=$1', [STAGING_IDS.tenant]),
      count(client, 'SELECT count(*) n FROM sobatnira.production_master_versions WHERE factory_id=$1'),
      count(client, "SELECT count(*) n FROM sobatnira.factory_subscriptions WHERE factory_id=$1 AND status<>'ENDED'"),
    ]);
    await seedStaging(client, { users });
    const first = await snapshot();
    await seedStaging(client, { users });
    assert.deepEqual(await snapshot(), first);
    assert.deepEqual(first, [1, 2, 2, 2, 6, 1]);

    const members = (await client.query('SELECT * FROM sobatnira.platform_factory_users($1)', [STAGING_IDS.factory])).rows
      .filter((row) => row.kind === 'member');
    assert.equal(members.length, 2);
    assert.ok(members.every((row) => row.mismatch === false));

    assert.equal(await count(client, 'SELECT count(*) n FROM sobatnira.platform_admins WHERE user_id=$1 AND is_active', [users.superadmin]), 1);
    assert.equal(await count(client, 'SELECT count(*) n FROM sobatnira.factory_memberships WHERE user_id=$1', [users.superadmin]), 0);
    assert.equal(await count(client, 'SELECT count(*) n FROM sobatnira.lots WHERE factory_id=$1'), 0);
    assert.equal(await count(client, 'SELECT count(*) n FROM public.source_documents WHERE factory_id=$1'), 0);
    assert.equal(await count(client, 'SELECT count(*) n FROM sobatnira.production_batches WHERE factory_id=$1'), 0);
    assert.equal(await count(client, 'SELECT count(*) n FROM operator_contacts WHERE factory_id=$1'), 0);
  });
});

test('staging seed registers the operator only with a valid E.164 phone', async () => {
  await withSyntheticUsers(async (client, users) => {
    await assert.rejects(seedStaging(client, { users, operatorPhone: '08123' }), /E\.164/);
    await seedStaging(client, { users, operatorPhone: '+12025550142' });
    assert.equal(await count(client, 'SELECT count(*) n FROM operator_contacts WHERE factory_id=$1 AND active'), 1);
  });
});
