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
  let supabase;
  try { supabase = new URL(env.SUPABASE_URL ?? ''); } catch { fail('SUPABASE_URL tidak valid.'); }
  if (supabase.hostname.toLowerCase() !== `${ref}.supabase.co`) fail('SUPABASE_URL bukan project staging.');
  // Runners prefer the dedicated URLs over DATABASE_URL, so each one that is set must point at staging too.
  for (const key of ['DATABASE_URL', 'DATABASE_MIGRATION_URL', 'DATABASE_OCR_URL', 'DATABASE_REPORTING_URL']) {
    if (key !== 'DATABASE_URL' && !env[key]?.trim()) continue;
    let database;
    try { database = new URL(env[key] ?? ''); } catch { fail(`${key} tidak valid.`); }
    const direct = database.hostname.toLowerCase() === `db.${ref}.supabase.co`;
    const pooler = decodeURIComponent(database.username) === `postgres.${ref}` &&
      database.hostname.toLowerCase().endsWith('.pooler.supabase.com');
    if (!['postgres:', 'postgresql:'].includes(database.protocol) || !(direct || pooler)) fail(`${key} bukan project staging.`);
  }
  return { ref };
}

// CLI form gates npm run staging:migrate before any migration runner connects.
if (require.main === module) {
  try { console.log(`Target staging: ${assertStagingTarget(process.env).ref}`); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}

module.exports = { assertStagingTarget, StagingTargetError, FORBIDDEN_REFS };
