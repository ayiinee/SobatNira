// Clean demo factory for the staging Supabase project: identities and masters only, no transactions.
// Usage (from apps/api): node --env-file=../../.env.staging scripts/seed-staging.cjs [--apply]
// Without --apply every database write is rolled back; Auth accounts are only created with --apply.
const { randomBytes } = require('node:crypto');
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { assertStagingTarget, StagingTargetError } = require('./staging-target.cjs');

const STAGING_MARKER = 'sobatnira-staging-demo-v1';
const id = (n) => `5a000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const STAGING_IDS = { tenant: id(1), factory: id(2), suppliers: [id(11), id(12)], operator: id(21) };
const TENANT_NAME = 'Usaha Demo SobatNira';
const FACTORY_NAME = 'Pabrik Demo SobatNira';
const EMAILS = { admin: 'admin.staging@example.invalid', owner: 'owner.staging@example.invalid',
  superadmin: 'superadmin.staging@example.invalid' };
const NAMES = { admin: 'Admin Demo', owner: 'Owner Demo', superadmin: 'Superadmin Demo' };
const SUPPLIERS = ['Pemasok Demo Sumber Rejo', 'Pemasok Demo Tani Makmur'];
const CANE_TYPES = [['BL', 'Bululawang'], ['PS', 'PS 862']];
const WOKS = [['W1', 'Wajan 1', 200], ['W2', 'Wajan 2', 200], ['W3', 'Wajan 3', 200]];
const GRADES = [['A', 'Grade A'], ['B', 'Grade B'], ['C', 'Grade C']];
const PLAN = { code: 'DEMO', name: 'Demo', noteQuota: 1000, aiReportQuota: 100 };
const accountsFile = resolve(__dirname, '../../../.tmp/staging/demo-accounts.json');
const E164 = /^\+[1-9]\d{7,14}$/;

/** Writes the demo factory inside the caller's transaction. users: { admin, owner, superadmin } auth.users ids. */
async function seedStaging(client, { users, operatorPhone }) {
  if (operatorPhone !== undefined && !E164.test(operatorPhone)) throw new StagingTargetError('STAGING_OPERATOR_PHONE harus format E.164, contoh +6281234567890.');
  await client.query('SELECT pg_advisory_xact_lock(1397637710, 3)');
  const { tenant, factory } = STAGING_IDS;
  const clash = await client.query('SELECT 1 FROM sobatnira.tenants WHERE lower(name)=lower($1) AND id<>$2', [TENANT_NAME, tenant]);
  if (clash.rowCount) throw new StagingTargetError('Nama tenant demo sudah dipakai tenant lain.');
  // Upserts undo rehearsal edits (suspend, rename, role change) so a reseed restores the demo state.
  await client.query(`INSERT INTO sobatnira.tenants(id,name) VALUES($1,$2)
    ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, is_active=true`, [tenant, TENANT_NAME]);
  await client.query(`INSERT INTO sobatnira.factories(id,tenant_id,name) VALUES($1,$2,$3)
    ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, is_active=true`, [factory, tenant, FACTORY_NAME]);
  if ((await client.query('SELECT 1 FROM sobatnira.factory_memberships WHERE user_id=$1', [users.superadmin])).rowCount) {
    throw new StagingTargetError('Akun superadmin tidak boleh menjadi anggota pabrik.');
  }
  for (const role of ['admin', 'owner']) {
    const user = users[role];
    await client.query(`INSERT INTO sobatnira.tenant_memberships(tenant_id,user_id) VALUES($1,$2)
      ON CONFLICT (tenant_id,user_id) DO UPDATE SET is_active=true`, [tenant, user]);
    await client.query(`INSERT INTO sobatnira.factory_memberships(tenant_id,factory_id,user_id,role) VALUES($1,$2,$3,$4)
      ON CONFLICT (tenant_id,factory_id,user_id) DO UPDATE SET role=EXCLUDED.role, is_active=true`, [tenant, factory, user, role]);
    // Review access mirrors the factory role so the dashboard reports the member as in sync.
    await client.query(`INSERT INTO review_memberships(user_id,factory_id,role,active) VALUES($1,$2,$3,true)
      ON CONFLICT (user_id,factory_id) DO UPDATE SET role=EXCLUDED.role, active=true`, [user, factory, role.toUpperCase()]);
  }
  await client.query(`INSERT INTO sobatnira.platform_admins(user_id) VALUES($1)
    ON CONFLICT (user_id) DO UPDATE SET is_active=true`, [users.superadmin]);
  for (const [index, supplier] of STAGING_IDS.suppliers.entries()) {
    await client.query('INSERT INTO sobatnira.suppliers(id,tenant_id,name) VALUES($1,$2,$3) ON CONFLICT (id) DO NOTHING', [supplier, tenant, SUPPLIERS[index]]);
  }
  for (const [code, name] of CANE_TYPES) {
    await client.query('INSERT INTO sobatnira.cane_types(tenant_id,code,name) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [tenant, code, name]);
  }
  for (const [kind, rows] of [['wok', WOKS], ['grade', GRADES]]) for (const [code, name, capacity] of rows) {
    await client.query(`INSERT INTO sobatnira.production_master_versions(tenant_id,factory_id,kind,code,version,name,capacity_liters,active,actor_id,reason)
      VALUES($1,$2,$3,$4,1,$5,$6,true,$7,'Seed staging demo') ON CONFLICT DO NOTHING`,
    [tenant, factory, kind, code, name, capacity ?? null, users.admin]);
  }
  await client.query(`INSERT INTO sobatnira.plans(code,name,note_quota,ai_report_quota,monthly_price,overage_note_price)
    VALUES($1,$2,$3,$4,0,0) ON CONFLICT (code) DO NOTHING`, [PLAN.code, PLAN.name, PLAN.noteQuota, PLAN.aiReportQuota]);
  await client.query(`INSERT INTO sobatnira.factory_subscriptions(tenant_id,factory_id,plan_id,status,starts_on,created_by)
    SELECT $1,$2,p.id,'ACTIVE',(now() AT TIME ZONE 'Asia/Jakarta')::date,$3 FROM sobatnira.plans p
    WHERE p.code=$4 AND NOT EXISTS (SELECT 1 FROM sobatnira.factory_subscriptions s WHERE s.factory_id=$2 AND s.status<>'ENDED')`,
  [tenant, factory, users.superadmin, PLAN.code]);
  if (operatorPhone) {
    await client.query(`INSERT INTO operator_contacts(id,factory_id,display_name,phone_e164,active) VALUES($1,$2,'Operator Demo',$3,true)
      ON CONFLICT (id) DO UPDATE SET phone_e164=EXCLUDED.phone_e164, active=true`, [STAGING_IDS.operator, factory, operatorPhone]);
  }
  return { tenant, factory, users, operator: Boolean(operatorPhone) };
}

async function authUser(config, role, saved, existing) {
  const email = EMAILS[role];
  if (existing && existing.raw_app_meta_data?.sobatnira_seed !== STAGING_MARKER) {
    throw new StagingTargetError(`Email ${email} sudah dipakai akun lain; seeder tidak mengubahnya.`);
  }
  const previous = saved?.accounts?.[role];
  if (existing && previous?.userId === existing.id && typeof previous.password === 'string') return previous;
  const password = randomBytes(24).toString('base64url') + 'aA1!';
  // Admin API confirms the synthetic user without sending mail.
  const response = await fetch(new URL(`/auth/v1/admin/users${existing ? `/${existing.id}` : ''}`, config.url), {
    method: existing ? 'PUT' : 'POST',
    headers: { apikey: config.secretKey, Authorization: `Bearer ${config.secretKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, email_confirm: true, app_metadata: { sobatnira_seed: STAGING_MARKER },
      user_metadata: { display_name: NAMES[role] } }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new StagingTargetError(`Pembuatan akun ${role} gagal (HTTP ${response.status}).`);
  const { id: userId } = await response.json();
  if (!/^[0-9a-f-]{36}$/i.test(String(userId))) throw new StagingTargetError(`Supabase tidak mengembalikan ID akun ${role}.`);
  return { email, password, userId };
}

async function main() {
  const apply = process.argv.includes('--apply');
  const { ref } = assertStagingTarget(process.env);
  const { Client } = require('pg');
  const { loadConfiguration } = require('../dist/config/backend.config');
  const { postgresClientOptions } = require('../dist/database/postgres.config');
  const { assertBusinessMigrationsApplied } = require('../dist/database/migrations');
  const config = loadConfiguration();
  if (!config.postgres || !config.supabase?.secretKey) throw new StagingTargetError('Isi DATABASE_URL dan SUPABASE_SECRET_KEY di .env.staging.');
  const phone = process.env.STAGING_OPERATOR_PHONE || undefined;
  const client = new Client(postgresClientOptions(config));
  client.on('error', () => {});
  await client.connect();
  let open = false;
  try {
    await assertBusinessMigrationsApplied(client);
    if (!(await client.query("SELECT to_regclass('review_memberships') r")).rows[0].r) throw new StagingTargetError('Jalankan npm run db:migrate:ocr dulu.');
    let saved;
    try { saved = JSON.parse(readFileSync(accountsFile, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (saved && saved.supabaseUrl !== config.supabase.url) saved = undefined;
    const accounts = {};
    for (const role of Object.keys(EMAILS)) {
      const existing = (await client.query('SELECT id, raw_app_meta_data FROM auth.users WHERE lower(email)=$1', [EMAILS[role]])).rows[0];
      if (!apply) { accounts[role] = { userId: existing?.id }; continue; }
      accounts[role] = await authUser(config.supabase, role, saved, existing);
    }
    if (apply) {
      mkdirSync(resolve(accountsFile, '..'), { recursive: true });
      writeFileSync(accountsFile, JSON.stringify({ supabaseUrl: config.supabase.url, ref, accounts }, null, 2) + '\n', { mode: 0o600 });
    }
    if (Object.values(accounts).some((a) => !a.userId)) {
      console.log('Dry-run: akun Auth belum ada; jalankan dengan --apply untuk membuatnya.');
      return;
    }
    await client.query('BEGIN'); open = true;
    const summary = await seedStaging(client, { users: Object.fromEntries(Object.entries(accounts).map(([r, a]) => [r, a.userId])), operatorPhone: phone });
    await client.query(apply ? 'COMMIT' : 'ROLLBACK'); open = false;
    console.log(`${apply ? 'Seed staging tersimpan' : 'Dry-run selesai (rollback)'}: ${FACTORY_NAME} di project ${ref}.`);
    if (!summary.operator) console.log('Peringatan: STAGING_OPERATOR_PHONE kosong; operator WhatsApp belum dibuat.');
    if (apply) console.log('Kredensial akun tersimpan privat di .tmp/staging/demo-accounts.json.');
  } finally {
    if (open) await client.query('ROLLBACK').catch(() => {});
    await client.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error instanceof StagingTargetError || error?.name === 'ConfigurationError' ? error.message
      : 'Seed staging gagal; periksa migrasi, koneksi dan izin. Aman dijalankan ulang.');
    process.exitCode = 1;
  });
}

module.exports = { seedStaging, STAGING_IDS, STAGING_MARKER, EMAILS, FACTORY_NAME, TENANT_NAME };
