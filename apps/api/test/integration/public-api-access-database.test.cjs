const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Client } = require('pg');
const { loadConfiguration } = require('../../dist/config/backend.config');
const { postgresClientOptions } = require('../../dist/database/postgres.config');
const { ocrMigrationSource } = require('../../dist/database/migration-sources');

const config = loadConfiguration();
const skip = !config.postgres && 'DATABASE_URL is required for this explicit integration test';

test('018 removes the Supabase default grants from public functions and the migration ledger', { skip }, async () => {
  assert.ok(['127.0.0.1', '[::1]', 'localhost'].includes(new URL(config.postgres.url).hostname),
    'Use a disposable loopback PostgreSQL server');
  const client = new Client(postgresClientOptions(config));
  await client.connect();
  const reachable = async () => (await client.query(`
    SELECT r||':'||p.proname AS what FROM pg_proc p, unnest(ARRAY['anon','authenticated']) r
    WHERE p.pronamespace='public'::regnamespace AND has_function_privilege(r, p.oid, 'EXECUTE')
      AND p.proname = ANY(ARRAY['ai_capture_document_transition','ai_record_gemini_observation','assert_review_push_worker',
        'review_push_claim','review_push_begin','review_push_finish','review_push_revoke','attach_photo_to_sheet'])
    UNION ALL
    SELECT r||':ledger' FROM unnest(ARRAY['anon','authenticated']) r
    WHERE has_table_privilege(r, 'public.sobatnira_migrations', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')`)).rows;
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO public;
      DO $$ BEGIN
        IF to_regrole('anon') IS NULL THEN CREATE ROLE anon NOLOGIN; END IF;
        IF to_regrole('authenticated') IS NULL THEN CREATE ROLE authenticated NOLOGIN; END IF;
      END $$;
      GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO anon, authenticated;
      GRANT ALL ON public.sobatnira_migrations TO anon, authenticated`);
    assert.equal((await reachable()).length, 18);
    await client.query((await ocrMigrationSource('018_revoke_public_api_access.sql')).sql);
    assert.deepEqual(await reachable(), []);
  } finally {
    await client.query('ROLLBACK');
    await client.end();
  }
});
