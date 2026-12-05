const assert = require('node:assert/strict');
const { readFileSync, writeFileSync } = require('node:fs');
const { join, resolve, basename, dirname } = require('node:path');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');

const root = resolve(__dirname, '../..');
const api = join(root, 'apps/api');
const { Client } = require(join(api, 'node_modules/pg'));
const { applyMigrations } = require(join(api, 'dist/database/migrations'));

async function main() {
  const configFile = process.argv[2];
  assert.ok(configFile, 'Pass a disposable PostgreSQL cluster JSON with data and port');
  const cluster = JSON.parse(readFileSync(configFile, 'utf8'));
  assert.ok(Number.isInteger(cluster.port) && cluster.port >= 1024 && cluster.port <= 65535);
  assert.ok(/^sobatnira-pr05f-[0-9a-f]{32}$/.test(basename(dirname(cluster.data))));
  const inherited = Object.keys(process.env).filter(key => /^(DATABASE_URL|TEST_DATABASE_URL|SUPABASE_|R2_|GEMINI_|OPENROUTER_|WHATSAPP_|AI_SERVICE_|ANDROID_REVIEW_PUSH_|NODE_ENV)/.test(key));
  assert.deepEqual(inherited, [], 'Start the fixture runner without inherited application configuration');

  const base = 'postgres://synthetic_admin@127.0.0.1:' + cluster.port + '/';
  const admin = new Client({ connectionString: base + 'postgres' });
  const dbName = 'sobatnira_pr05f_' + randomUUID().replaceAll('-', '').slice(0, 24);
  let created = false;
  await admin.connect();
  try {
    const { rows: [server] } = await admin.query("SELECT current_setting('data_directory') AS dir, host(inet_server_addr()) AS host");
    assert.equal(server.host, '127.0.0.1');
    assert.equal(resolve(server.dir).toLowerCase(), resolve(cluster.data).toLowerCase());
    await admin.query("DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF; IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF; END $$");
    await admin.query('CREATE DATABASE ' + dbName);
    created = true;
    const url = base + dbName;
    const db = new Client({ connectionString: url });
    await db.connect();
    try {
      await db.query('CREATE SCHEMA auth; CREATE TABLE auth.users (id uuid PRIMARY KEY, aud text, role text, email text, created_at timestamptz, updated_at timestamptz)');
      await applyMigrations(db);
    } finally { await db.end(); }

    // These suites call business code with explicit synthetic reviewer identities to seed read models.
    const testFiles = process.argv.length > 3 ? process.argv.slice(3) : [
      'test/document_flow.test.cjs', 'test/auth.test.cjs', 'test/production-report.test.cjs',
      'test/adaptive-poller.test.cjs', 'test/report-storage.test.cjs', 'test/integration/owner-agent-database.test.cjs',
      'test/integration/owner-assistant-database.test.cjs', 'test/integration/batch-sources-database.test.cjs', 'test/catalog-cache.test.cjs',
      'test/integration/migration-preflight-database.test.cjs', '../../tools/langflow-poc/production-insight.test.mjs',
    ];
    const run = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...testFiles], {
      cwd: api, env: { ...process.env, DATABASE_URL: url, TEST_DATABASE_URL: url }, encoding: 'utf8', timeout: 240_000,
    });
    writeFileSync(join(dirname(resolve(configFile)), 'api-tests.log'), (run.stdout || '') + (run.stderr || ''));
    process.stdout.write((run.stdout || '').split(/\r?\n/).slice(-22).join('\n'));
    if (run.error) throw run.error;
    if (run.status !== 0) process.exitCode = 1;
  } finally {
    if (created) await admin.query('DROP DATABASE ' + dbName);
    await admin.end();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
