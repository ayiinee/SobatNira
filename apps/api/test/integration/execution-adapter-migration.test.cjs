const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const { applyMigrations } = require('../../dist/database/migrations');
const { businessMigrationSources } = require('../../dist/database/migration-sources');

const connection = process.env.TEST_DATABASE_URL;
const newMigration = '034_ai_execution_adapter_capabilities.sql';
const ledger = 'SELECT name,checksum,applied_at FROM sobatnira._migrations ORDER BY name';

test('adapter migration preserves existing ledger records and rejects unknown capabilities', { skip: !connection }, async () => {
  const url = new URL(connection);
  assert.equal(url.hostname, '127.0.0.1');
  assert.match(url.pathname, /^\/sobatnira_pr05f_[a-f0-9]+$/);
  const database = 'sobatnira_observers_' + randomUUID().replaceAll('-', '');
  const admin = new Client({ connectionString: url.href });
  await admin.connect();
  try {
    await admin.query('CREATE DATABASE ' + database);
    url.pathname = '/' + database;
    const db = new Client({ connectionString: url.href });
    try {
      await db.connect();
      await db.query(`CREATE SCHEMA auth;
        CREATE TABLE auth.users(id uuid PRIMARY KEY,aud text,role text,email text,
          created_at timestamptz,updated_at timestamptz);
        CREATE SCHEMA sobatnira;
        CREATE TABLE sobatnira._migrations(name text PRIMARY KEY,checksum text NOT NULL,
          applied_at timestamptz NOT NULL DEFAULT now())`);
      for (const {name,sql,checksum} of businessMigrationSources().filter(source=>source.name<newMigration)) {
        await db.query(sql);
        await db.query('INSERT INTO sobatnira._migrations(name,checksum) VALUES($1,$2)',[name,checksum]);
      }
      const before = (await db.query(ledger)).rows;
      assert.equal(before.at(-1).name, '033_ai_execution_ledger.sql');
      const tables = ['ai_execution_events','ai_business_outbox'];
      const append = (table,capability) => db.query(`INSERT INTO sobatnira.${table}
        (event_id,tenant_id,factory_id,execution_id,task_id,correlation_id,source_record_id,
          capability,lifecycle_status,event_at,attempt_number)
        VALUES(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),
          gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),$1,'SUCCEEDED',clock_timestamp(),1)
        RETURNING event_id`,[capability]);
      const recorded = await Promise.all(tables.map(table=>append(table,'analytics')));
      const pending=businessMigrationSources().filter(source=>source.name>=newMigration).map(source=>source.name);
      assert.deepEqual(await applyMigrations(db),pending);
      assert.deepEqual(await applyMigrations(db),[]);
      assert.deepEqual((await db.query(ledger)).rows.slice(0,-pending.length),before);
      for (const [index,table] of tables.entries()) {
        const result = await db.query(`SELECT event_id FROM sobatnira.${table}`);
        assert.deepEqual(result.rows,recorded[index].rows);
        await append(table,'openclaw_help');
        await append(table,'langflow');
        await assert.rejects(append(table,'unknown'), {code:'23514'});
      }
    } finally {
      await db.end();
      await admin.query('DROP DATABASE ' + database);
    }
  } finally { await admin.end(); }
});
