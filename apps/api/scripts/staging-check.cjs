// Read-only readiness report for the staging demo database. Exit code 1 when any check fails.
// Usage (from apps/api): node --env-file=../../.env.staging scripts/staging-check.cjs
const { assertStagingTarget, StagingTargetError } = require('./staging-target.cjs');
const { STAGING_IDS, EMAILS, STAGING_MARKER } = require('./seed-staging.cjs');
const { transactionalTables } = require('./staging-reset.cjs');

const one = async (client, sql, values) => (await client.query(sql, values)).rows[0];

/** checks[].level: 'fail' blocks the demo, 'warn' is reported only. */
async function stagingReadiness(client) {
  const checks = [];
  const add = (name, ok, detail, level = 'fail') => checks.push({ name, ok, detail, level });
  const ocr = await one(client, "SELECT to_regclass('public.review_memberships') IS NOT NULL AS ok");
  const business = await one(client, "SELECT to_regclass('sobatnira._migrations') IS NOT NULL AS ok");
  add('Migrasi bisnis dan OCR', ocr.ok && business.ok, ocr.ok && business.ok ? 'terpasang' : 'jalankan db:migrate dan db:migrate:ocr');
  if (!ocr.ok || !business.ok) return { ok: false, checks };

  const tenants = await one(client, 'SELECT count(*)::int n FROM sobatnira.tenants');
  const factory = await one(client, `SELECT f.is_active AND t.is_active AS active FROM sobatnira.factories f
    JOIN sobatnira.tenants t ON t.id=f.tenant_id WHERE f.id=$1`, [STAGING_IDS.factory]);
  add('Tenant tunggal', tenants.n === 1, `${tenants.n} tenant`);
  add('Pabrik demo aktif', Boolean(factory?.active), factory ? 'ada' : 'belum diseed');

  const accounts = await one(client, `SELECT count(*)::int n FROM auth.users WHERE lower(email) = ANY($1::text[])
    AND email_confirmed_at IS NOT NULL AND raw_app_meta_data->>'sobatnira_seed'=$2`, [Object.values(EMAILS), STAGING_MARKER]);
  add('Akun demo terkonfirmasi', accounts.n === 3, `${accounts.n}/3 akun`);

  const members = (await client.query('SELECT role, mismatch FROM sobatnira.platform_factory_users($1) WHERE kind=$2',
    [STAGING_IDS.factory, 'member'])).rows;
  const unsynced = members.filter((m) => m.mismatch).length;
  add('Akses admin dan owner sinkron', members.length === 2 && unsynced === 0, `${members.length} anggota, ${unsynced} tidak sinkron`);

  const superadmin = await one(client, `SELECT count(*)::int n FROM sobatnira.platform_admins p JOIN auth.users u ON u.id=p.user_id
    WHERE p.is_active AND lower(u.email)=$1 AND NOT EXISTS (SELECT 1 FROM sobatnira.factory_memberships m WHERE m.user_id=p.user_id)`,
  [EMAILS.superadmin]);
  add('Superadmin aktif dan bukan anggota pabrik', superadmin.n === 1, `${superadmin.n} akun`);

  const subscription = await one(client, "SELECT count(*)::int n FROM sobatnira.factory_subscriptions WHERE factory_id=$1 AND status='ACTIVE'", [STAGING_IDS.factory]);
  add('Langganan aktif', subscription.n === 1, `${subscription.n} langganan`);

  const masters = await one(client, `SELECT
    (SELECT count(*)::int FROM sobatnira.suppliers WHERE tenant_id=$1) suppliers,
    (SELECT count(*)::int FROM sobatnira.cane_types WHERE tenant_id=$1 AND is_active) cane,
    (SELECT count(*)::int FROM sobatnira.production_master_versions WHERE factory_id=$2 AND kind='wok' AND active) woks,
    (SELECT count(*)::int FROM sobatnira.production_master_versions WHERE factory_id=$2 AND kind='grade' AND active) grades`,
  [STAGING_IDS.tenant, STAGING_IDS.factory]);
  add('Master data lengkap', masters.suppliers >= 2 && masters.cane >= 2 && masters.woks >= 1 && masters.grades >= 1,
    `${masters.suppliers} pemasok, ${masters.cane} jenis tebu, ${masters.woks} wajan, ${masters.grades} grade`);

  const filled = [];
  for (const table of await transactionalTables(client)) {
    if ((await client.query(`SELECT EXISTS (SELECT 1 FROM ${table}) AS any`)).rows[0].any) filled.push(table);
  }
  add('Transaksi kosong', filled.length === 0, filled.length ? `berisi: ${filled.slice(0, 5).join(', ')}${filled.length > 5 ? ', ...' : ''}` : 'bersih');

  const operator = await one(client, 'SELECT count(*)::int n FROM operator_contacts WHERE factory_id=$1 AND active', [STAGING_IDS.factory]);
  add('Operator WhatsApp aktif', operator.n >= 1, `${operator.n} operator`, 'warn');

  return { ok: checks.every((c) => c.ok || c.level === 'warn'), checks };
}

async function main() {
  assertStagingTarget(process.env);
  const { Client } = require('pg');
  const { loadConfiguration } = require('../dist/config/backend.config');
  const { postgresClientOptions } = require('../dist/database/postgres.config');
  const client = new Client(postgresClientOptions(loadConfiguration()));
  client.on('error', () => {});
  await client.connect();
  try {
    await client.query('BEGIN READ ONLY');
    const { ok, checks } = await stagingReadiness(client);
    for (const c of checks) console.log(`${c.ok ? 'PASS' : c.level === 'warn' ? 'WARN' : 'FAIL'}  ${c.name}: ${c.detail}`);
    console.log(ok ? 'Staging siap demo.' : 'Staging belum siap.');
    if (!ok) process.exitCode = 1;
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    await client.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error instanceof StagingTargetError || error?.name === 'ConfigurationError' ? error.message
      : 'Cek staging gagal; periksa koneksi dan migrasi.');
    process.exitCode = 1;
  });
}

module.exports = { stagingReadiness };
