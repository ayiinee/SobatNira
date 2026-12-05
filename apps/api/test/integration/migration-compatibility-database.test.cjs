const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { readdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { Client } = require('pg');
const {
  applyMigrations, assertBusinessMigrationsApplied, MigrationCompatibilityError, MIGRATIONS_DIRECTORY,
} = require('../../dist/database/migrations');
const { Database } = require('../../dist/documents/database');

const url = process.env.TEST_DATABASE_URL;
const releaseName = '024_production_snapshot_lot_lookup.sql';
const releaseChecksum = '4c815e0e56ef9e7c47dc754ca09e8a32cf5d200642b450be8d3490963569d344';
const qa = {
  name: '023_production_snapshot_lot_lookup.sql',
  sql: [
    'CREATE INDEX IF NOT EXISTS production_snapshots_lot_latest_idx',
    '  ON sobatnira.production_calculation_snapshots',
    '    (tenant_id, factory_id, is_synthetic, lot_id, approved_at DESC, id DESC);',
    '',
  ].join('\n'),
};

const digest = sql => createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');

function readMigrations(directory) {
  return readdirSync(directory).filter(name => /^\d+_[a-z0-9_]+\.sql$/.test(name)).sort().map(name => ({
    name, sql: readFileSync(join(directory, name), 'utf8'),
  }));
}

const business = readMigrations(MIGRATIONS_DIRECTORY);
const ocr = readMigrations(join(MIGRATIONS_DIRECTORY, 'ocr'));
const shared = business.filter(({ name }) => name < '023_');
const history = files => files.map(({ name, sql }) => ({ name, checksum: digest(sql) }));
const businessLedger = async client => (await client.query(
  'SELECT name, checksum, applied_at::text FROM sobatnira._migrations ORDER BY name')).rows;

async function withDatabase(admin, origin, run) {
  const name = 'sobatnira_pr05e_' + randomUUID().replaceAll('-', '');
  const connection = new URL(origin);
  connection.pathname = '/' + name;
  await admin.query('CREATE DATABASE ' + name);
  const client = new Client({ connectionString: connection.href });
  try {
    await client.connect();
    await client.query('CREATE SCHEMA auth');
    await client.query(`CREATE TABLE auth.users (
      id uuid PRIMARY KEY, aud text, role text, email text, created_at timestamptz, updated_at timestamptz)`);
    return await run(client, connection.href);
  } finally {
    await client.end();
    await admin.query('DROP DATABASE ' + name);
  }
}

// Replay the earlier SQL without the new runner's index adoption.
async function historicalBusiness(client, files) {
  await client.query('BEGIN');
  try {
    await client.query(`CREATE SCHEMA sobatnira;
      CREATE TABLE sobatnira._migrations (name text PRIMARY KEY, checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now())`);
    for (const { name, sql } of files) {
      await client.query(sql);
      await client.query('INSERT INTO sobatnira._migrations(name, checksum) VALUES ($1, $2)', [name, digest(sql)]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function index(client) {
  return (await client.query(`SELECT c.oid::text, pg_relation_filenode(c.oid)::text AS filenode,
    pg_get_indexdef(c.oid, 0, false) AS definition, i.indisvalid, i.indisready, i.indislive
    FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid
    WHERE c.oid = to_regclass('sobatnira.production_snapshots_lot_latest_idx')`)).rows[0];
}

async function schema(client) {
  return (await client.query("SELECT tablename FROM pg_tables WHERE schemaname = 'sobatnira' ORDER BY tablename"))
    .rows.map(({ tablename }) => tablename);
}

async function withOcrRunner(connection, run) {
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = connection;
  const database = new Database();
  try {
    await run(database);
  } finally {
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
    await database.onModuleDestroy();
  }
}

test('snapshot lookup migration compatibility on PostgreSQL', { skip: !url, timeout: 90_000 }, async t => {
  const origin = new URL(url);
  assert.ok(['127.0.0.1', '[::1]', 'localhost'].includes(origin.hostname), 'Use a disposable loopback PostgreSQL server');
  assert.equal(origin.search, '', 'Use a direct test URL without host or connection overrides');
  assert.equal(digest(qa.sql), '4a4fb169cf96ae4287418a5ba425ad5525af17b4af09dbe1f8d3bd4d4f37d7da');
  assert.equal(digest(business.find(({ name }) => name === releaseName).sql), releaseChecksum);
  const admin = new Client({ connectionString: origin.href });
  await admin.connect();
  t.after(() => admin.end());
  const { rows: [{ host }] } = await admin.query('SELECT host(inet_server_addr()) AS host');
  assert.ok(['127.0.0.1', '::1'].includes(host), 'Connected server must listen on loopback');

  let freshSchema, freshDefinition;
  await t.test('A: fresh business migration applies in order and replays without changes', () =>
    withDatabase(admin, origin, async client => {
      assert.deepEqual(await applyMigrations(client), business.map(({ name }) => name));
      await assertBusinessMigrationsApplied(client);
      const ledger = await businessLedger(client);
      assert.deepEqual(ledger.map(({ name, checksum }) => ({ name, checksum })), history(business));
      const initial = await index(client);
      assert.ok(initial.indisvalid && initial.indisready && initial.indislive);
      freshSchema = await schema(client);
      freshDefinition = initial.definition;
      assert.deepEqual(await applyMigrations(client), []);
      assert.deepEqual(await businessLedger(client), ledger);
      assert.deepEqual(await index(client), initial);
    }));

  await t.test('B: QA history converges and retains the existing physical index and previous ledger rows', () =>
    withDatabase(admin, origin, async client => {
      assert.equal(shared.length, 26);
      await historicalBusiness(client, [...shared, qa]);
      const before = await businessLedger(client);
      const original = await index(client);
      assert.equal(original.definition, freshDefinition);
      assert.deepEqual(await applyMigrations(client), business.slice(shared.length).map(({ name }) => name));
      await assertBusinessMigrationsApplied(client);
      assert.deepEqual(await index(client), original);
      assert.deepEqual(await schema(client), freshSchema);
      const after = await businessLedger(client);
      assert.deepEqual(after.filter(row => before.some(prior => prior.name === row.name)), before);
      assert.deepEqual(after.filter(({ name }) => name !== qa.name).map(({ name, checksum }) => ({ name, checksum })),
        history(business));
      assert.deepEqual(await applyMigrations(client), []);
      assert.deepEqual(await businessLedger(client), after);
    }));

  await t.test('C: a release ledger with 024 keeps its checksum, timestamp and index', () =>
    withDatabase(admin, origin, async client => {
      await historicalBusiness(client, business.filter(({ name }) => name <= releaseName));
      const before = await businessLedger(client);
      const original = await index(client);
      assert.equal(before.find(({ name }) => name === releaseName).checksum, releaseChecksum);
      assert.deepEqual(await applyMigrations(client), business.filter(({ name }) => name > releaseName).map(({ name }) => name));
      await assertBusinessMigrationsApplied(client);
      assert.deepEqual((await businessLedger(client)).slice(0, before.length), before);
      assert.deepEqual(await index(client), original);
      assert.deepEqual(await applyMigrations(client), []);
    }));

  await t.test('D: a same-name index with different sort order rolls back the entire attempt', () =>
    withDatabase(admin, origin, async client => {
      await historicalBusiness(client, shared);
      await client.query(`CREATE INDEX production_snapshots_lot_latest_idx
        ON sobatnira.production_calculation_snapshots
          (tenant_id, factory_id, is_synthetic, lot_id, approved_at ASC, id DESC)`);
      const before = await businessLedger(client);
      const original = await index(client);
      assert.notEqual(original.definition, freshDefinition);
      await assert.rejects(applyMigrations(client), error => error instanceof MigrationCompatibilityError &&
        /production_snapshots_lot_latest_idx.*024_production_snapshot_lot_lookup/.test(error.message));
      assert.deepEqual(await businessLedger(client), before);
      assert.deepEqual(await index(client), original);
      const { rows: [objects] } = await client.query(`SELECT
        to_regclass('sobatnira.production_batch_corrections') AS prior_pending,
        to_regclass('sobatnira.catalog_cache_versions') AS later_pending`);
      assert.deepEqual(objects, { prior_pending: null, later_pending: null });
    }));

  await t.test('E: OCR uses its independent ledger and replays unchanged', () =>
    withDatabase(admin, origin, (client, connection) => withOcrRunner(connection, async database => {
      await database.migrate();
      await database.assertMigrationsApplied();
      const read = async () => (await client.query(
        'SELECT name, checksum, applied_at::text FROM public.sobatnira_migrations ORDER BY name')).rows;
      const before = await read();
      assert.deepEqual(before.map(({ name, checksum }) => ({ name, checksum })), history(ocr));
      await database.migrate();
      assert.deepEqual(await read(), before);
      const { rows: [objects] } = await client.query(`SELECT to_regclass('sobatnira._migrations') AS business,
        to_regclass('public.review_push_deliveries')::text AS last_ocr`);
      assert.deepEqual(objects, { business: null, last_ocr: 'review_push_deliveries' });
    })));

  await t.test('E: a conflicting OCR relation rolls back previous DDL and ledger creation', () =>
    withDatabase(admin, origin, (client, connection) => withOcrRunner(connection, async database => {
      await client.query('CREATE TABLE public.admin_review_notifications (fixture_marker integer)');
      await assert.rejects(database.migrate(), { code: '42P07' });
      const { rows: [objects] } = await client.query(`SELECT to_regclass('public.sobatnira_migrations') AS ledger,
        to_regclass('public.document_jobs') AS prior_ddl,
        to_regclass('public.admin_review_notifications')::text AS conflict`);
      assert.deepEqual(objects, { ledger: null, prior_ddl: null, conflict: 'admin_review_notifications' });
    })));
});
