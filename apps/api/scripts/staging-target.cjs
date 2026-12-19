// Every staging script calls this before connecting, so a wrong env file stops before any write.
class StagingTargetError extends Error {}

// Showcase (Mojoagung) and the previous project are never staging targets.
const FORBIDDEN_REFS = new Set(['vimmrnccaiweovnydybq', 'fisogjvvmqhsxpkfdxyd']);

function fail(message) { throw new StagingTargetError(message); }

function assertStagingTarget(env) {
  if (env.SOBATNIRA_DEPLOYMENT !== 'staging') fail('Set SOBATNIRA_DEPLOYMENT=staging untuk skrip staging.');
  const ref = env.SOBATNIRA_STAGING_PROJECT_REF ?? '';
  if (!/^[a-z]{20}$/.test(ref)) fail('SOBATNIRA_STAGING_PROJECT_REF tidak valid.');
  if (FORBIDDEN_REFS.has(ref)) fail('Project ini bukan staging; skrip staging ditolak.');
  let supabase, database;
  try { supabase = new URL(env.SUPABASE_URL ?? ''); database = new URL(env.DATABASE_URL ?? ''); }
  catch { fail('SUPABASE_URL atau DATABASE_URL tidak valid.'); }
  if (supabase.hostname.toLowerCase() !== `${ref}.supabase.co`) fail('SUPABASE_URL bukan project staging.');
  const direct = database.hostname.toLowerCase() === `db.${ref}.supabase.co`;
  const pooler = decodeURIComponent(database.username) === `postgres.${ref}` &&
    database.hostname.toLowerCase().endsWith('.pooler.supabase.com');
  if (!['postgres:', 'postgresql:'].includes(database.protocol) || !(direct || pooler)) {
    fail('DATABASE_URL bukan project staging.');
  }
  return { ref };
}

module.exports = { assertStagingTarget, StagingTargetError, FORBIDDEN_REFS };
