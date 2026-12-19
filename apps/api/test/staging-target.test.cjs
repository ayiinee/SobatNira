const assert = require('node:assert/strict');
const test = require('node:test');
const { assertStagingTarget, StagingTargetError } = require('../scripts/staging-target.cjs');

const ref = 'abcdefghijklmnopqrst';
const valid = {
  SOBATNIRA_DEPLOYMENT: 'staging',
  SOBATNIRA_STAGING_PROJECT_REF: ref,
  SUPABASE_URL: `https://${ref}.supabase.co`,
  DATABASE_URL: `postgresql://postgres.${ref}:x@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres`,
};

test('staging target accepts matching pooler and direct URLs', () => {
  assert.deepEqual(assertStagingTarget(valid), { ref });
  assert.deepEqual(assertStagingTarget({ ...valid, DATABASE_URL: `postgresql://postgres:x@db.${ref}.supabase.co:5432/postgres` }), { ref });
});

test('staging target rejects anything that is not the declared staging project', () => {
  const other = 'zyxwvutsrqponmlkjihg';
  for (const env of [
    { ...valid, SOBATNIRA_DEPLOYMENT: '' },
    { ...valid, SOBATNIRA_DEPLOYMENT: 'production' },
    { ...valid, SOBATNIRA_STAGING_PROJECT_REF: 'not-a-ref' },
    // Showcase and previous projects are never staging, even when every value agrees.
    { SOBATNIRA_DEPLOYMENT: 'staging', SOBATNIRA_STAGING_PROJECT_REF: 'vimmrnccaiweovnydybq',
      SUPABASE_URL: 'https://vimmrnccaiweovnydybq.supabase.co',
      DATABASE_URL: 'postgresql://postgres.vimmrnccaiweovnydybq:x@aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres' },
    { ...valid, SUPABASE_URL: `https://${other}.supabase.co` },
    { ...valid, DATABASE_URL: `postgresql://postgres.${other}:x@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres` },
    { ...valid, DATABASE_URL: `postgresql://postgres:x@127.0.0.1:5432/${ref}` },
    { ...valid, DATABASE_URL: 'not a url' },
    // Migration and role-separated URLs take precedence over DATABASE_URL in the runners.
    { ...valid, DATABASE_MIGRATION_URL: `postgresql://postgres.${other}:x@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres` },
    { ...valid, DATABASE_OCR_URL: 'postgresql://postgres.vimmrnccaiweovnydybq:x@aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres' },
  ]) assert.throws(() => assertStagingTarget(env), StagingTargetError);
});

test('staging-target CLI exits non-zero without a staging env', () => {
  const { spawnSync } = require('node:child_process');
  const run = spawnSync(process.execPath, [require.resolve('../scripts/staging-target.cjs')], { env: { PATH: process.env.PATH }, encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /SOBATNIRA_DEPLOYMENT=staging/);
});
