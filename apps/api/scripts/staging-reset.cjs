// Empties every transactional table on staging, keeps identities and masters, then reseeds.
// Usage (from apps/api): node --env-file=../../.env.staging scripts/staging-reset.cjs --apply --confirm <project-ref>
const { assertStagingTarget, StagingTargetError } = require('./staging-target.cjs');
const { seedStaging, EMAILS } = require('./seed-staging.cjs');

const KEEP_TABLES = [
  'public.sobatnira_migrations', 'sobatnira._migrations',
  'sobatnira.tenants', 'sobatnira.factories', 'sobatnira.tenant_memberships', 'sobatnira.factory_memberships',
  'public.review_memberships', 'public.operator_contacts', 'sobatnira.factory_isolation_key',
  'sobatnira.platform_admins', 'sobatnira.platform_settings', 'sobatnira.plans', 'sobatnira.factory_subscriptions',
  'sobatnira.cost_rates', 'sobatnira.suppliers', 'sobatnira.cane_types', 'sobatnira.production_master_versions',
  'sobatnira.catalog_cache_versions',
  // Legacy B1 masters; empty on a fresh staging database.
  'sobatnira.pans', 'sobatnira.grades', 'sobatnira.additives', 'sobatnira.production_configs', 'sobatnira.price_versions',
];

async function transactionalTables(client) {
  const { rows } = await client.query(`SELECT format('%I.%I', n.nspname, c.relname) AS name
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE c.relkind IN ('r','p') AND n.nspname IN ('public','sobatnira') AND NOT c.relispartition
      AND format('%I.%I', n.nspname, c.relname) <> ALL($1::text[]) ORDER BY 1`, [KEEP_TABLES]);
  return rows.map((row) => row.name);
}

/** Truncates every non-kept table in the caller's transaction and returns their names. */
async function resetTransactions(client) {
  const tables = await transactionalTables(client);
  // TRUNCATE ... CASCADE would also empty a kept table that references a truncated one: refuse instead.
  const { rows: blocked } = await client.query(`SELECT DISTINCT format('%I.%I', kn.nspname, k.relname) AS kept
    FROM pg_constraint fk JOIN pg_class k ON k.oid=fk.conrelid JOIN pg_namespace kn ON kn.oid=k.relnamespace
    JOIN pg_class t ON t.oid=fk.confrelid JOIN pg_namespace tn ON tn.oid=t.relnamespace
    WHERE fk.contype='f' AND format('%I.%I', kn.nspname, k.relname) = ANY($1::text[])
      AND format('%I.%I', tn.nspname, t.relname) = ANY($2::text[])`, [KEEP_TABLES, tables]);
  if (blocked.length) throw new StagingTargetError(`Reset ditolak: tabel tetap merujuk tabel transaksi (${blocked.map((r) => r.kept).join(', ')}).`);
  if (tables.length) await client.query(`TRUNCATE ${tables.join(', ')} RESTART IDENTITY CASCADE`);
  return tables;
}

async function seededUsers(client) {
  const users = {};
  for (const [role, email] of Object.entries(EMAILS)) {
    const row = (await client.query('SELECT id FROM auth.users WHERE lower(email)=$1', [email])).rows[0];
    if (!row) throw new StagingTargetError('Akun demo belum ada; jalankan staging:seed -- --apply dulu.');
    users[role] = row.id;
  }
  return users;
}

async function main() {
  const { ref } = assertStagingTarget(process.env);
  const confirm = process.argv[process.argv.indexOf('--confirm') + 1];
  if (!process.argv.includes('--apply') || !process.argv.includes('--confirm') || confirm !== ref) {
    throw new StagingTargetError(`Reset menghapus semua transaksi staging. Jalankan ulang dengan --apply --confirm ${ref}.`);
  }
  const { Client } = require('pg');
  const { loadConfiguration } = require('../dist/config/backend.config');
  const { postgresClientOptions } = require('../dist/database/postgres.config');
  const client = new Client(postgresClientOptions(loadConfiguration()));
  client.on('error', () => {});
  await client.connect();
  let open = false;
  try {
    await client.query('BEGIN'); open = true;
    const tables = await resetTransactions(client);
    await seedStaging(client, { users: await seededUsers(client), operatorPhone: process.env.STAGING_OPERATOR_PHONE || undefined });
    await client.query('COMMIT'); open = false;
    console.log(`Reset staging selesai: ${tables.length} tabel transaksi dikosongkan, data dasar diseed ulang.`);
    console.log('Objek foto di bucket R2 staging tidak dihapus oleh reset ini.');
  } finally {
    if (open) await client.query('ROLLBACK').catch(() => {});
    await client.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error instanceof StagingTargetError || error?.name === 'ConfigurationError' ? error.message
      : 'Reset staging gagal; tidak ada perubahan yang disimpan.');
    process.exitCode = 1;
  });
}

module.exports = { KEEP_TABLES, resetTransactions, transactionalTables, seededUsers };
