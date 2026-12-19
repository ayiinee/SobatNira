# Staging Demo Environment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Siapkan lingkungan staging terpisah (Supabase project baru + Railway) dengan satu pabrik demo yang bersih, akun admin/owner/superadmin/operator siap pakai, dan dashboard superadmin yang menandai pabrik aktif serta akses yang sinkron.

**Architecture:** Database staging adalah Supabase project baru `sobatnira-staging`, terpisah dari `vimmrnccaiweovnydybq` (showcase Mojoagung) dan `fisogjvvmqhsxpkfdxyd`. Semua skrip yang menulis ke staging lewat satu guard `assertStagingTarget(env)` yang menolak project lain. Seeder idempoten membuat identitas dan master data saja; transaksi (nota, kloter, batch, stok) nol sampai demo berjalan. Skrip reset mengosongkan transaksi lalu memanggil seeder lagi, sehingga staging bisa dibersihkan setelah gladi. Dashboard memakai read model `platform_tenants` yang ditambah status aktif dan sinkron per pabrik.

**Tech Stack:** NestJS + `pg` (apps/api), React + Vite + vitest (apps/admin), Flutter (apps/mobile), Supabase Postgres 17 + Auth, Railway (Dockerfile root), Cloudflare R2.

**Spec:** Permintaan pengguna 2026-12-19 (sesi ini) + keputusan: project baru ($0/bulan), akun admin + owner + superadmin + operator WhatsApp, hosting Railway staging. Acuan: `docs/admin-dashboard.md`, `docs/development.md`, `docs/internal/demo-and-testing.md`.

## Global Constraints

- Basis kode: `origin/main` @ `7d21f12`, branch `feat/staging-demo-env`, worktree `D:/Dev/SobatNira-staging`.
- Project staging: nama `sobatnira-staging`, org `gidqbvnflwxmrqjtpaib`, region `ap-southeast-1`.
- Ref terlarang untuk skrip staging: `vimmrnccaiweovnydybq`, `fisogjvvmqhsxpkfdxyd`.
- Rahasia hanya di `.env.staging` (sudah diabaikan oleh `.env.*` di `.gitignore`) dan di Railway. Kredensial akun demo hanya di `.tmp/staging/demo-accounts.json` (mode 0600).
- Email akun sintetis memakai domain `example.invalid`. Pabrik: tenant `Usaha Demo SobatNira`, pabrik `Pabrik Demo SobatNira`.
- Nomor operator WhatsApp diambil dari `STAGING_OPERATOR_PHONE` (E.164); tanpa nilai ini operator tidak dibuat dan seeder mencetak peringatan.
- `NODE_ENV=production` di Railway; mode staging ditandai `SOBATNIRA_DEPLOYMENT=staging`, bukan nilai `NODE_ENV` baru (config hanya menerima `development|test|production`).
- Teks UI Bahasa Indonesia, sentence case, tanpa emoji (aturan `docs/admin-dashboard.md`).
- Superadmin tidak boleh anggota pabrik; sesi superadmin wajib `aal2` (TOTP didaftarkan pengguna sendiri saat login pertama).

## Review Focus

1. Skrip staging dijalankan dengan `.env` (database showcase) → harus berhenti sebelum koneksi, tanpa menulis apa pun.
2. Seeder dijalankan dua kali → tidak ada baris ganda, kata sandi yang tersimpan tetap berlaku.
3. Reset setelah gladi → semua transaksi nol, akun dan master data tetap, pabrik kembali `tidak aktif`, akses tetap sinkron.
4. Anggota dengan `factory_memberships` aktif tapi `review_memberships` tidak ada → tenant list menampilkan `1 akses tidak sinkron`.
5. Email demo sudah dipakai akun non-seed → seeder menolak dan tidak mengubah akun itu (pola `seed-demo.mjs`).

---

### Task 1: Guard target staging

**Files:**
- Create: `apps/api/scripts/staging-target.cjs`
- Test: `apps/api/test/staging-target.test.cjs`

**Interfaces:**
- Produces: `assertStagingTarget(env: NodeJS.ProcessEnv): { ref: string }` — melempar `StagingTargetError` (diekspor) bila gagal.

Aturan: `env.SOBATNIRA_DEPLOYMENT === 'staging'`; `env.SOBATNIRA_STAGING_PROJECT_REF` cocok `/^[a-z]{20}$/` dan tidak di daftar terlarang; host `SUPABASE_URL` = `<ref>.supabase.co`; `DATABASE_URL` memuat ref sebagai host `db.<ref>.supabase.co` atau username pooler `postgres.<ref>`.

- [ ] **Step 1: Tulis tes gagal** — `staging-target.test.cjs` dengan `node:test`:
  - lolos: env lengkap ref `abcdefghijklmnopqrst`, pooler URL `postgresql://postgres.abcdefghijklmnopqrst:x@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres` → `{ ref: 'abcdefghijklmnopqrst' }`.
  - tolak: `SOBATNIRA_DEPLOYMENT` kosong; ref `vimmrnccaiweovnydybq`; `SUPABASE_URL` ref berbeda; `DATABASE_URL` ref berbeda; `DATABASE_URL` tidak valid. Semua `assert.throws(..., StagingTargetError)`.
- [ ] **Step 2:** `cd apps/api && npm test` → FAIL (modul tidak ada).
- [ ] **Step 3:** Implementasi `assertStagingTarget` di `staging-target.cjs` (CommonJS, tanpa dependensi).
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** Commit `feat(api): guard target staging untuk skrip demo`.

### Task 2: Seeder pabrik demo staging

**Files:**
- Create: `apps/api/scripts/seed-staging.cjs`
- Modify: `apps/api/package.json` (script `"staging:seed": "npm run build --silent && node scripts/seed-staging.cjs"`)
- Test: `apps/api/test/integration/staging-seed-database.test.cjs`

**Interfaces:**
- Consumes: `assertStagingTarget` (Task 1).
- Produces: `seedStaging(client: pg.Client, options: { users: Record<Role, string>, operatorPhone?: string }): Promise<SeedSummary>` (diekspor untuk tes), konstanta `STAGING_IDS` (`tenant`, `factory`, `suppliers[2]`) dan `STAGING_MARKER = 'sobatnira-staging-demo-v1'`. `Role = 'admin' | 'owner' | 'superadmin'`.

Perilaku `main()` (hanya dengan `--apply`; tanpa flag = dry-run dalam transaksi yang di-rollback, pola `seed-showcase.cjs`):
1. `assertStagingTarget(process.env)` sebelum koneksi.
2. Buat/temukan 3 akun Auth lewat Admin API (`/auth/v1/admin/users`, `email_confirm: true`, `app_metadata.sobatnira_seed = STAGING_MARKER`): `admin.staging@example.invalid`, `owner.staging@example.invalid`, `superadmin.staging@example.invalid`. Tolak email yang sudah dipakai akun tanpa marker. Simpan/reuse kata sandi di `.tmp/staging/demo-accounts.json` (pola `seed-demo.mjs`).
3. Satu transaksi + `pg_advisory_xact_lock(1397637710, 3)`, semua `INSERT ... ON CONFLICT DO NOTHING` dengan ID tetap:
   - tenant, pabrik, `tenant_memberships` admin+owner, `factory_memberships` (`admin`, `owner`), `review_memberships` (`ADMIN`, `OWNER`, `active = true`) — harus sinkron.
   - `platform_admins(user_id)` untuk superadmin; superadmin tanpa membership pabrik.
   - `operator_contacts(factory_id, phone_e164, display_name 'Operator Demo', active true)` bila `operatorPhone` ada.
   - master: 2 pemasok, 2 jenis tebu, wajan, grade A/B/C, BTP, versi konfigurasi produksi aktif, versi harga, tarif biaya, langganan plan aktif. Kolom wajib dibaca dari migrasi 001–056; ambil nilai dari `seed-production.cjs` / `seed-showcase.cjs` agar alur produksi bisa langsung jalan.
   - Tidak ada baris di tabel transaksi (lots, dokumen, batch, stok, audit).
4. Cetak ringkasan; jangan cetak kata sandi.

- [ ] **Step 1: Tulis tes gagal** di `staging-seed-database.test.cjs` memakai `useTransactionFixture` (`test/integration/database-fixture.cjs`), dengan user Auth sintetis dibuat di fixture:
  - `seedStaging` dua kali → `count(*)` tenants/factories/memberships/suppliers sama dengan sekali jalan.
  - `platform_factory_users(STAGING_IDS.factory)` → semua baris `kind='member'` punya `mismatch = false`.
  - superadmin ada di `platform_admins` dan tidak ada di `factory_memberships`.
  - `sobatnira.lots`, `public.source_documents`, `sobatnira.production_batches` untuk pabrik = 0.
  - tanpa `operatorPhone` → `operator_contacts` pabrik = 0.
- [ ] **Step 2:** `npm run build && node --test test/integration/staging-seed-database.test.cjs` → FAIL.
- [ ] **Step 3:** Implementasi `seedStaging` + `main()`.
- [ ] **Step 4:** Tes → PASS; `npm test` tetap PASS.
- [ ] **Step 5:** Commit `feat(api): seeder pabrik demo staging`.

### Task 3: Reset dan cek kesiapan staging

**Files:**
- Create: `apps/api/scripts/staging-reset.cjs`, `apps/api/scripts/staging-check.cjs`
- Modify: `apps/api/package.json` (`"staging:reset"`, `"staging:check"`)
- Test: `apps/api/test/integration/staging-reset-database.test.cjs`

**Interfaces:**
- Consumes: `assertStagingTarget`, `seedStaging`, `STAGING_IDS`.
- Produces: `KEEP_TABLES: string[]` (qualified names), `resetTransactions(client): Promise<string[]>` (daftar tabel yang di-truncate), `stagingReadiness(client): Promise<{ ok: boolean, checks: { name: string, ok: boolean, detail: string }[] }>`.

`KEEP_TABLES` = tabel migrasi, identitas, keanggotaan, platform (`platform_admins`, `platform_settings`, `plans`, `factory_subscriptions`), master (pemasok, jenis tebu, wajan, grade, BTP, konfigurasi, harga, tarif biaya, versi master), `operator_contacts`, `review_memberships`. Reset = `TRUNCATE <semua tabel lain di schema public dan sobatnira> RESTART IDENTITY CASCADE`, lalu `seedStaging` lagi. Tolak bila `TRUNCATE CASCADE` akan menyentuh tabel di `KEEP_TABLES` (cek FK dari `pg_constraint` sebelum eksekusi). Butuh `--apply` dan konfirmasi ketik ref project.

`staging:check` mencetak tabel PASS/FAIL: migrasi bisnis + OCR terpasang, tepat 1 tenant dan 1 pabrik, 3 akun seed terkonfirmasi, akses sinkron, superadmin aktif, langganan aktif, master lengkap, transaksi nol, operator aktif (WARN bila tidak ada). Exit code 1 bila ada FAIL.

- [ ] **Step 1: Tulis tes gagal**: seed → sisipkan satu lot + satu `production_batches` sintetis → `resetTransactions` → lot/batch = 0, membership & pemasok tetap; `stagingReadiness` → `ok === true`. Tes kedua: membership review dinonaktifkan → check `akses sinkron` FAIL.
- [ ] **Step 2:** Tes → FAIL.
- [ ] **Step 3:** Implementasi kedua skrip.
- [ ] **Step 4:** Tes → PASS.
- [ ] **Step 5:** Commit `feat(api): reset dan cek kesiapan staging`.

### Task 4: Status aktif dan sinkron di daftar tenant

**Files:**
- Create: `apps/api/migrations/057_platform_tenant_health.sql`
- Modify: `apps/api/src/platform/platform.types.ts`, `apps/api/src/platform/platform-read.repository.ts`, `apps/admin/src/api/types.ts`, `apps/admin/src/pages/TenantsPage.tsx`, `apps/admin/src/pages/TenantDetailPage.tsx`, `apps/admin/src/preview/fixtures.ts`
- Test: `apps/api/test/integration/platform-read-database.test.cjs`, `apps/admin/src/pages/pages.smoke.test.tsx`

**Interfaces:**
- Produces: `TenantFactory` bertambah `inactive: boolean` dan `accessMismatches: number` (API dan admin, nama sama).

Migrasi 057: `CREATE OR REPLACE` `platform_tenants` dan `platform_tenant` (tipe RETURNS sama, isi jsonb `factories` bertambah) dengan `inactive = f.is_active AND (last_approved_at IS NULL OR last_approved_at < now() - make_interval(days => platform_setting_int('inactive_factory_days')))` (definisi sama dengan 049) dan `accessMismatches` = jumlah anggota dengan kondisi `mismatch` yang sama seperti `platform_factory_users` (EXECUTE dinamis bila `public.review_memberships` ada, 0 bila tidak). Pertahankan REVOKE/GRANT seperti 048.

UI: kolom `Pabrik` di `TenantsPage` menampilkan per pabrik badge `Aktif` (ok) / `Tidak aktif` (warn) dan `Akses sinkron` (ok) / `N akses tidak sinkron` (warn). Detail tenant menampilkan badge yang sama di kartu pabrik.

- [ ] **Step 1: Tulis tes gagal** di `platform-read-database.test.cjs`: pabrik tanpa nota sah → `inactive: true`, `accessMismatches: 0`; set `review_memberships.active=false` untuk satu admin → `accessMismatches: 1`; tambah `document_approvals` hari ini → `inactive: false`. Di smoke test admin: fixture pratinjau dengan satu pabrik `accessMismatches: 2` → teks `2 akses tidak sinkron` tampil.
- [ ] **Step 2:** `npm run test:platform-db` (dan file read) + `cd apps/admin && npm test` → FAIL.
- [ ] **Step 3:** Migrasi 057, repository/types API, types/halaman admin, fixture pratinjau.
- [ ] **Step 4:** Tes → PASS; `cd apps/admin && npm run build && npm run check:bundle` → PASS.
- [ ] **Step 5:** Commit `feat(admin): status aktif dan sinkron per pabrik`.

### Task 5: Konfigurasi dan runbook staging

**Files:**
- Create: `.env.staging.example`, `docs/staging.md`
- Modify: `tools/mobile_config.mjs:22` (baca `process.env.SOBATNIRA_ENV_FILE || '.env'`), `docs/development.md` (tautan ke `docs/staging.md`), `docs/admin-dashboard.md` (arti badge baru)

`.env.staging.example`: semua kunci dari `.env.example` dengan nilai kosong + `SOBATNIRA_DEPLOYMENT=staging`, `SOBATNIRA_STAGING_PROJECT_REF=`, `STAGING_OPERATOR_PHONE=`, `R2_BUCKET_NAME=` (bucket staging privat terpisah). `docs/staging.md` berisi urutan:
1. Buat `.env.staging` dari contoh; isi kunci dari dashboard Supabase staging.
2. `npm run db:migrate`, `npm run db:migrate:ocr`, `scripts/database-runtime-grants.sql` bila memakai role runtime, `npm run db:security-preflight` — semua dengan `node --env-file=../../.env.staging`.
3. `staging:seed -- --apply`, `staging:check`.
4. Railway: service `api-staging` (Dockerfile root), `ai-staging` (apps/ai), admin statis (`apps/admin` build dengan `VITE_*` staging); variabel dari `.env.staging`; tambahkan domain ke `CORS_ORIGINS`.
5. Bridge WhatsApp/OpenClaw diarahkan ke `api-staging` (`SOBATNIRA_API_URL`).
6. Flutter APK: `$env:SOBATNIRA_ENV_FILE='.env.staging'; node tools/mobile_config.mjs` lalu `flutter build apk`.
7. Login superadmin → daftar TOTP. Gladi alur demo → `staging:reset -- --apply` sebelum demo.

- [ ] **Step 1:** Tulis file dan perubahan di atas.
- [ ] **Step 2:** `node --test` tidak terdampak; jalankan `node tools/mobile_config.mjs` dengan dan tanpa `SOBATNIRA_ENV_FILE` → keduanya menulis `.tmp/mobile/public-defines.json`.
- [ ] **Step 3:** Commit `docs(repo): runbook lingkungan staging demo`.

### Task 6: Provisioning staging nyata dan verifikasi

Butuh pengguna untuk: kunci rahasia Supabase staging, password DB, bucket R2 staging, nomor operator, akses Railway, pendaftaran TOTP.

- [ ] **Step 1:** Buat project lewat Supabase MCP (`confirm_cost` $0 → `create_project` nama `sobatnira-staging`, region `ap-southeast-1`). Catat ref.
- [ ] **Step 2:** Pengguna mengisi `.env.staging` (secret key, `DATABASE_URL` pooler, R2 staging, `STAGING_OPERATOR_PHONE`).
- [ ] **Step 3:** Jalankan langkah 2–3 runbook. `staging:check` → semua PASS.
- [ ] **Step 4:** MCP `get_advisors` (security, performance) pada ref staging → tidak ada temuan level ERROR.
- [ ] **Step 5:** Jalankan API, AI, admin lokal dengan `.env.staging`; login admin di Flutter (`--connected`) dan superadmin di admin. Verifikasi: tenant list menampilkan `Pabrik Demo SobatNira` dengan `Tidak aktif` + `Akses sinkron`.
- [ ] **Step 6:** Gladi alur: kirim nota sintetis (`Nota_Template_Tebu.pdf` cetak/foto) lewat operator → admin sahkan → produksi → laporan owner. Dashboard → `Aktif`. Lalu `staging:reset -- --apply` → `staging:check` PASS dan pabrik kembali `Tidak aktif`.
- [ ] **Step 7:** Pengguna membuat service Railway sesuai runbook; ulangi `/health` dan satu login pada URL Railway.
