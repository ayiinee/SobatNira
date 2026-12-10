# Superadmin Fase 3 "Kelola" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Onboarding tenant, pabrik, dan user tenant, suspend, paket, kuota, dan tagihan manual berjalan dari dashboard tanpa SQL manual. Setiap aksi tulis diaudit dan aman diklik dua kali.

**Architecture:**
- **Bagian A (Task 1–4), kelola tenant dan akses.**
  - Migrasi 052 menambah tabel idempotensi `platform_requests` dan fungsi tulis definer untuk tenant, pabrik, suspend, dan membership. Setiap fungsi tulis mencatat audit platform di transaksinya.
  - Worker OCR berhenti mengambil job pabrik yang di-suspend. Tes database membuktikan semua jalur menghormati suspend.
  - NestJS membuka route tulis `/platform/*`. Undangan memakai `SupabaseAuthService.inviteByEmail` yang sudah ada.
  - `apps/admin` menambah form dan tombol di halaman Tenant.
- **Bagian B (Task 5–9), paket, kuota, dan tagihan.**
  - Migrasi 053 menambah paket, langganan, peringatan kuota, overage, tagihan, dan pengaturan.
  - Job penyapuan Fase 2 sekaligus mengevaluasi kuota.
  - Satu-satunya batas keras berlaku di permintaan laporan agen owner.
  - `apps/admin` menambah layar Paket, Kuota, Tagihan, dan Pengaturan. Flutter owner menampilkan banner kuota.

**Tech Stack:** PostgreSQL (Supabase), NestJS, React 19 + Vite 8, TanStack Query 5, TanStack Table, Vitest, `node:test`, Flutter.

**Spec:** [PRD final dan rencana induk](2026-12-10-superadmin-master-plan.md), bagian "Fase 3. Kelola" dan "Aturan yang berlaku di semua fase". Desain asal: [spec](../specs/2026-12-10-superadmin-dashboard-design.md).

## Keputusan rencana ini

Rencana induk mengizinkan penyesuaian nama dan cara selama perilaku dan kriteria terima tetap. Penyesuaian yang diambil:

1. **Idempotensi di database.**
   - Setiap aksi tulis membawa header `Idempotency-Key` (UUID). Fungsi tulis menyimpan respons sukses di `sobatnira.platform_requests`, dengan kunci `(idempotency_key)` dan cocokan `actor`, `action`, dan hash permintaan.
   - Kunci yang sama dengan permintaan yang sama mengembalikan respons tersimpan tanpa efek baru. Kunci yang sama dengan permintaan lain ditolak 409.
   - Respons gagal tidak disimpan, jadi permintaan yang gagal bisa diulang dengan kunci yang sama.
2. **Fungsi tulis mengembalikan `{"error": "<KODE>"}`, bukan `RAISE`.** `DatabaseService` menyamarkan SQLSTATE menjadi 409 atau 503 generik. Kode galat dipetakan ke HTTP di repository.
3. **Route membership memakai pasangan pabrik dan user.** `factory_memberships` tidak punya `id`, jadi route-nya `POST /platform/factories/:factoryId/members/:userId/deactivate` dan `.../activate`.
4. **Suspend hanya mengubah `is_active`.** Sesi agen, tautan WhatsApp, dan membership tidak dicabut, sehingga aktivasi ulang memulihkan semuanya.
   - Hampir semua jalur sudah memfilter `factories.is_active` dan `tenants.is_active`: intake WhatsApp (`intake.ts`), review (`ACTIVE_REVIEW_ACCESS_SQL`), route pabrik (`ACTIVE_ACCESS_SQL`), agen owner, pengiriman laporan, dan tautan WhatsApp.
   - Pengecualian yang diperbaiki di Task 2: klaim job worker OCR (`processing.ts`) tidak memfilter, sehingga job pabrik yang di-suspend gagal membaca foto dan terus diulang.
5. **Kuota laporan AI memakai definisi `AI_REPORT` Fase 2.** Yang dihitung adalah `report_exports` dengan `delivery_target IS NOT NULL`, yaitu laporan yang diminta lewat agen owner. Ekspor dari Flutter dan dari jalur WhatsApp roles tidak dihitung dan tidak dibatasi. Pemakaian dihitung langsung dari `report_exports`, bukan dari `usage_monthly`, supaya batas keras tidak tertinggal 10 menit.
6. **Kuota nota dihitung dari `usage_monthly`.** Angkanya tertinggal paling lama sekitar 10 menit, dan ini dapat diterima untuk peringatan dan overage.
7. **Pabrik tanpa langganan berjalan tidak punya batas.** Tidak ada peringatan, overage, atau penolakan laporan.
8. **Ambang peringatan.**
   - Ambang pertama disimpan di setting `quota_warning_percent` (default 80, rentang 50–99). Ambang kedua tetap 100.
   - Peringatan WhatsApp yang bersifat opsional tidak dibangun di fase ini.
9. **Paket tidak diisi otomatis.** Harga dan kuota masih keputusan terbuka, jadi migrasi tidak membuat paket.
10. **Endpoint kuota owner mengikuti pola route pabrik Flutter:** `GET /tenants/:tenantId/factories/:factoryId/quota`.
11. **Nomor tagihan `SN-<YYYYMM periode>-<5 digit sequence>`.** Contohnya `SN-202612-00001`.
12. **Operator tidak diubah.** Operator tetap dinonaktifkan lewat `operator_contacts` dan auditnya yang sudah ada. Dashboard hanya menampilkannya (Fase 1). Tidak ada impersonation.

## Global Constraints

- Migrasi baru `052_platform_management.sql` dan `053_platform_plans.sql` di `apps/api/migrations`. Tabel di skema `sobatnira`, `ENABLE ROW LEVEL SECURITY`, `REVOKE ALL ... FROM PUBLIC, anon, authenticated`.
- Fungsi baru: `LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp`, `STABLE` untuk baca dan `VOLATILE` untuk tulis. Nama tabel berkualifikasi skema. Tabel `public.*` (runner OCR) hanya disentuh lewat SQL dinamis yang dijaga `to_regclass(...) IS NOT NULL`, pola 048–050.
- Grant fungsi: `REVOKE ALL ON FUNCTION ... FROM PUBLIC,anon,authenticated`, lalu blok `DO` yang memberi `EXECUTE` ke `sobatnira_app` bila role ada. Signature yang sama ditambahkan ke `apps/api/scripts/database-runtime-grants.sql`. Fungsi bantu internal `platform_request_replay` dan `platform_request_remember` tidak diberi grant.
- Setiap fungsi tulis:
  - Signature diawali `(p_actor uuid, p_key uuid, p_hash text, ...)`.
  - Memanggil `platform_request_replay` lebih dulu dan `platform_request_remember` di akhir.
  - Memanggil `sobatnira.record_platform_audit(actor, ACTION, tenant, factory, reason, metadata)` di transaksi yang sama, hanya bila ada perubahan.
  - Respons sukses berbentuk `{"ok": true, ...}`.
- Kode galat dan pemetaan HTTP-nya (pesan persis):
  - `KEY_REUSED` 409 `Idempotency-Key sudah dipakai untuk permintaan lain.`
  - `TENANT_NOT_FOUND` 404 `Tenant tidak ditemukan.`
  - `FACTORY_NOT_FOUND` 404 `Pabrik tidak ditemukan.`
  - `MEMBER_NOT_FOUND` 404 `Anggota tidak ditemukan pada pabrik ini.`
  - `MEMBER_INACTIVE` 409 `Anggota ini nonaktif. Aktifkan kembali dari daftar anggota.`
  - `ROLE_CONFLICT` 409 `Akun ini sudah terdaftar dengan peran lain di pabrik ini.`
  - `PLATFORM_ADMIN` 409 `Akun superadmin tidak boleh menjadi anggota pabrik.`
  - `PLAN_NOT_FOUND` 404 `Paket tidak ditemukan.`
  - `PLAN_INACTIVE` 409 `Paket tidak aktif.`
  - `CODE_TAKEN` 409 `Kode paket sudah dipakai.`
  - `INVOICE_NOT_FOUND` 404 `Tagihan tidak ditemukan.`
  - `INVALID_TRANSITION` 409 `Perubahan status tagihan tidak diizinkan.`
  - `INVALID_SETTING` 400 `Nilai pengaturan tidak valid.`
- Header `Idempotency-Key` wajib di setiap `POST` dan `PUT` baru di `/platform/*`. Bila tidak ada atau bukan UUID: 400 `Idempotency-Key tidak valid.` `p_hash` = sha256 hex dari `JSON.stringify([action, ...argumen setelah key])` di NestJS.
- `reason`: string yang sudah di-trim, paling panjang 1000 karakter.
  - Wajib untuk suspend tenant/pabrik dan nonaktifkan anggota. Bila kosong: 400 `Alasan wajib diisi.`
  - Opsional untuk aksi lain.
- Nama tenant dan pabrik 1–200 karakter setelah trim (cek di tabel 001). Selain itu 400 `Nama tidak valid.`
- Modul policy:
  - `tenants`: tenant, pabrik, suspend.
  - `users`: undangan, membership.
  - `plans`: paket, langganan, kuota, tagihan.
  - `system`: pengaturan.
  - Semua modul ini sudah ada di `PLATFORM_ROLE_MODULES`.
- Bulan = bulan kalender `Asia/Jakarta`. Query `month` memakai `parseMonth` yang sudah ada.
- Intake nota tidak pernah diblokir oleh kuota, paket, atau tagihan.
- Teks UI berbahasa Indonesia. Uang memakai `fmtRupiah`.
- Verifikasi:
  - `npm test` di `apps/api`; `npm test` dan `npm run build` di `apps/admin`; `flutter analyze` dan `flutter test` di `apps/mobile` untuk Task 9.
  - Tes database hanya di PostgreSQL loopback sekali pakai (PGlite atau CI), tidak pernah ke Supabase bersama.

## Review Focus

1. **Klik ganda atau retry jaringan.** Membuat tenant atau mengundang dengan `Idempotency-Key` yang sama menghasilkan satu tenant dan satu email undangan. Route undangan memeriksa replay sebelum memanggil Supabase Auth. Diuji di Task 1 dan Task 3.
2. **Undangan Supabase gagal.** Tidak ada baris `tenant_memberships`, `factory_memberships`, maupun `review_memberships` yang tertinggal, dan mengulang dengan kunci yang sama mencoba lagi. Diuji di Task 3.
3. **Suspend di level tenant.** Suspend tenant, bukan hanya pabrik, menghentikan semua pabriknya. Aktivasi ulang membuat job OCR yang tertahan diproses lagi tanpa intervensi. Diuji di Task 2.
4. **Batas kuota tepat.**
   - Nota ke-kuota (pas 100%) memicu peringatan 100 tanpa overage. Nota ke-(kuota+1) tercatat sebagai overage 1.
   - Pengesahan pukul 01:00 WIB tanggal 1 masuk periode bulan Jakarta.
   - Diuji di Task 5.
5. **Laporan agen setelah kuota habis.** Permintaan dengan `messageId` yang sudah pernah dibuat sebelum kuota habis tetap mengembalikan laporan lamanya, karena replay mendahului cek kuota. Permintaan baru ditolak dengan pesan kuota. Diuji di Task 6.

---

## Bagian A. Kelola tenant dan akses

### Task 1: Migrasi 052, idempotensi, tenant, pabrik, suspend, dan membership

**Files:**
- Create: `apps/api/migrations/052_platform_management.sql`
- Modify: `apps/api/scripts/database-runtime-grants.sql`
- Create: `apps/api/test/integration/platform-management-database.test.cjs`

**Interfaces:**
- Produces (SQL, dipakai Task 2, 3, 5):
  - Tabel `sobatnira.platform_requests`:
    - Kolom: `idempotency_key uuid PRIMARY KEY`, `actor_user_id uuid NOT NULL REFERENCES sobatnira.platform_admins(user_id)`, `action text NOT NULL`, `request_hash text NOT NULL`, `response jsonb NOT NULL`, `created_at timestamptz NOT NULL DEFAULT clock_timestamp()`.
  - Fungsi bantu internal, tanpa grant:
    - `sobatnira.platform_request_replay(p_key uuid, p_actor uuid, p_action text, p_hash text) RETURNS jsonb`. Mengambil `pg_advisory_xact_lock(1397637710, hashtext(p_key::text))`, lalu mengembalikan:
      - `response` tersimpan bila actor, action, dan hash cocok.
      - `{"error":"KEY_REUSED"}` bila kunci ada tetapi tidak cocok.
      - `NULL` bila kunci belum ada.
    - `sobatnira.platform_request_remember(p_key uuid, p_actor uuid, p_action text, p_hash text, p_response jsonb) RETURNS jsonb`. Menyimpan, lalu mengembalikan `p_response`.
  - `sobatnira.platform_request_lookup(p_key uuid, p_actor uuid, p_action text, p_hash text) RETURNS jsonb`: STABLE, tanpa lock, hasilnya sama dengan replay. Dipakai route undangan sebelum memanggil Auth.
  - `sobatnira.platform_find_auth_user(p_email text) RETURNS TABLE(id uuid)`: dicocokkan dengan `lower(email)=lower(btrim(p_email))`, `LIMIT 2`.
  - Fungsi tulis. Semua parameternya diawali `(p_actor uuid, p_key uuid, p_hash text, ...)` dan semuanya mengembalikan `jsonb`. Format tiap baris: fungsi, parameter tambahan, respons sukses, galat, aksi audit.
    - `platform_create_tenant`
      - Parameter: `p_name text, p_reason text`.
      - Sukses: `{"ok":true,"tenantId":…}`.
      - Audit: `TENANT_CREATED`.
    - `platform_create_factory`
      - Parameter: `p_tenant uuid, p_name text, p_reason text`.
      - Sukses: `{"ok":true,"factoryId":…}`.
      - Galat: `TENANT_NOT_FOUND`.
      - Audit: `FACTORY_CREATED`.
    - `platform_set_tenant_active`
      - Parameter: `p_tenant uuid, p_active boolean, p_reason text`.
      - Sukses: `{"ok":true,"isActive":…,"changed":…}`.
      - Galat: `TENANT_NOT_FOUND`.
      - Audit: `TENANT_SUSPENDED` / `TENANT_ACTIVATED`.
    - `platform_set_factory_active`
      - Parameter: `p_factory uuid, p_active boolean, p_reason text`.
      - Sukses: sama dengan `platform_set_tenant_active`.
      - Galat: `FACTORY_NOT_FOUND`.
      - Audit: `FACTORY_SUSPENDED` / `FACTORY_ACTIVATED`.
    - `platform_add_member`
      - Parameter: `p_factory uuid, p_user uuid, p_role text, p_invited boolean, p_reason text`.
      - Sukses: `{"ok":true,"userId":…,"role":…,"isActive":true,"changed":…}`.
      - Galat: `FACTORY_NOT_FOUND`, `PLATFORM_ADMIN`, `MEMBER_INACTIVE`, `ROLE_CONFLICT`.
      - Audit: `MEMBER_ADDED`, dengan metadata `{userId, role, invited}`.
    - `platform_set_member_active`
      - Parameter: `p_factory uuid, p_user uuid, p_active boolean, p_reason text`.
      - Sukses: `{"ok":true,"userId":…,"role":…,"isActive":…,"changed":…}`.
      - Galat: `MEMBER_NOT_FOUND`.
      - Audit: `MEMBER_DEACTIVATED` / `MEMBER_ACTIVATED`, dengan metadata `{userId, role}`.

- [ ] **Step 1: Tulis tes yang gagal** di `platform-management-database.test.cjs`. Pakai pola koneksi dan fixture `platform-database.test.cjs` (Phase 0), dengan satu `platform_admins` aktif sebagai actor. Kasus:
  - `create tenant twice with the same key returns the same tenantId and one audit row`
  - `same key with another name returns KEY_REUSED`
  - `create factory under a missing tenant returns TENANT_NOT_FOUND and writes nothing`
  - `suspend then suspend again: second call changed=false, one TENANT_SUSPENDED audit row`
  - `add owner fills tenant_memberships, factory_memberships role owner and review_memberships role OWNER active` (bila tabel OCR ada)
  - `add member twice with different keys: second changed=false`
  - `add admin to a user that is owner of that factory returns ROLE_CONFLICT`
  - `add member for a platform admin user returns PLATFORM_ADMIN`
  - `add member whose factory membership is inactive returns MEMBER_INACTIVE`
  - `deactivate member sets factory and review membership inactive, revokes owner_agent_sessions and whatsapp_links, deletes review_push_installations`
  - `activate member restores factory, tenant and review membership`
  - `a failed call (TENANT_NOT_FOUND) stores no platform_requests row, so the same key succeeds after the tenant exists`
  - `anon and authenticated have no EXECUTE on any new function`

- [ ] **Step 2: Jalankan dan pastikan gagal.** Di PGlite loopback: `npm run db:migrate`, lalu `node --test --test-concurrency=1 test/integration/platform-management-database.test.cjs`. Hasil yang diharapkan: FAIL, karena fungsi belum ada.

- [ ] **Step 3: Tulis migrasi 052.** Catatan cara:
  - Urutan lock `platform_add_member` dan `platform_set_member_active` mengikuti `access.repository.ts`: baris `review_memberships` di-lock lebih dulu, baru `factory_memberships`.
  - Nonaktifkan anggota menyalin efek `revoke_factory_employee_channels` (046) untuk kedua role, tanpa syarat owner aktif.
  - Aktivasi ikut mengaktifkan `tenant_memberships`.
  - `platform_add_member` dengan `p_role` di luar `owner`/`admin` ditolak oleh CHECK tabel. NestJS memvalidasi lebih dulu.

- [ ] **Step 4: Jalankan tes dan pastikan lulus.** Perintahnya sama dengan Step 2. Hasil yang diharapkan: PASS.

- [ ] **Step 5: Commit** `feat(api): add platform management functions with idempotent writes`

### Task 2: Suspend dihormati di semua jalur

**Files:**
- Modify: `apps/api/src/documents/processing.ts` (CTE `candidate` di `processClaim`)
- Create: `apps/api/test/integration/factory-suspension-database.test.cjs`
- Modify (hanya bila tes menemukan jalur yang bocor): file jalur itu

**Interfaces:**
- Consumes: `platform_set_factory_active` dan `platform_set_tenant_active` dari Task 1.

- [ ] **Step 1: Tulis tes yang gagal.** Siapkan data dengan pola `test/document_flow.test.cjs` (`intakeFixture`, `DocumentProcessor`, aplikasi gabungan). Setiap kasus dijalankan dua kali: suspend pabrik, lalu suspend tenant.
  - `WhatsApp photo from an active operator of a suspended factory is refused and creates no source_documents row`
  - `review queue and approve for an admin of a suspended factory return 403 or 404`
  - `factory route GET /tenants/:t/factories/:f/lots returns 403`
  - `report export request returns 403 and report delivery skips the factory`
  - `owner agent query for a suspended factory is refused`
  - `a QUEUED OCR job of a suspended factory is not claimed by processOne; after activation it is claimed`
  - `existing documents, approvals and memberships are unchanged after suspend and activate`

- [ ] **Step 2: Jalankan dan pastikan kasus worker gagal.** Perintah: `node --test --test-concurrency=1 test/integration/factory-suspension-database.test.cjs`. Hasil yang diharapkan: kasus job OCR gagal, kasus lain lulus. Bila ada kasus lain yang gagal, jalur itu ikut diperbaiki di task ini dan dicatat di laporan.

- [ ] **Step 3: Perbaiki klaim worker.** CTE `candidate` join `document_revisions`, `source_documents`, `sobatnira.factories`, dan `sobatnira.tenants`, lalu mensyaratkan `f.is_active AND t.is_active`. Akibatnya job pabrik yang di-suspend tetap `QUEUED` dan tidak menambah `attempts`.

- [ ] **Step 4: Jalankan tes dan pastikan lulus.** Jalankan perintah Step 2 dan `npm test`.

- [ ] **Step 5: Commit** `fix(api): stop OCR claims for suspended factories and pin suspension paths`

### Task 3: Route tulis tenant, pabrik, undangan, dan membership

**Files:**
- Create: `apps/api/src/platform/platform-manage.controller.ts`, `apps/api/src/platform/platform-manage.repository.ts`, `apps/api/src/platform/platform-write.ts`
- Modify: `apps/api/src/platform/platform.module.ts`, `apps/api/.env.example`
- Create: `apps/api/test/platform-manage.test.cjs`, `apps/api/test/integration/platform-manage-routes-database.test.cjs`

**Interfaces:**
- Consumes: fungsi Task 1 dan `SupabaseAuthService.inviteByEmail(email): Promise<string>` (`src/auth/supabase-auth.service.ts`).
- Produces (dipakai Task 7):
  - `platform-write.ts` mengekspor:
    - `idempotencyKey(raw: unknown): string`
    - `requestHash(action: string, args: unknown[]): string`
    - `requiredReason(raw: unknown): string`
    - `optionalReason(raw: unknown): string | null`
    - `PLATFORM_ERRORS: Record<string, { status: 400 | 404 | 409; message: string }>`
    - `unwrap<T>(result: { error?: string } & T): T`, yang melempar HttpException sesuai `PLATFORM_ERRORS`.
  - Route. Format tiap baris: modul, body, lalu respons 200 bila berbeda dari respons fungsi tanpa `ok`.
    - `POST /platform/tenants`: modul `tenants`, body `{name, reason?}`.
    - `POST /platform/tenants/:id/factories`: modul `tenants`, body `{name, reason?}`.
    - `POST /platform/tenants/:id/suspend`: modul `tenants`, body `{reason}` wajib.
    - `POST /platform/tenants/:id/activate`: modul `tenants`, body `{reason?}`.
    - `POST /platform/factories/:id/suspend`: modul `tenants`, body `{reason}` wajib.
    - `POST /platform/factories/:id/activate`: modul `tenants`, body `{reason?}`.
    - `POST /platform/invitations`: modul `users`, body `{factoryId, email, role: 'owner'|'admin', reason?}`. Respons `{userId, role, isActive, inviteSent}`.
    - `POST /platform/factories/:factoryId/members/:userId/deactivate`: modul `users`, body `{reason}` wajib.
    - `POST /platform/factories/:factoryId/members/:userId/activate`: modul `users`, body `{reason?}`.

- [ ] **Step 1: Tulis tes unit yang gagal** di `platform-manage.test.cjs`. Repository dan `SupabaseAuthService` diganti tiruan.
  - `missing or non-UUID Idempotency-Key is 400 'Idempotency-Key tidak valid.'`
  - `suspend without reason is 400 'Alasan wajib diisi.'`
  - `invalid email is 400 'Email tidak valid.'; invalid role is 400 'Peran tidak valid.'`
  - `invitation replay found by lookup returns stored response and never calls inviteByEmail`
  - `invitation for an existing auth user adds membership with inviteSent false and no invite call`
  - `new email without PLATFORM_INVITES_ENABLED=true is 503 'Pendaftaran akun baru belum diaktifkan. Gunakan akun Auth yang sudah ada.'`
  - `inviteByEmail failure propagates 503 and add_member is never called`
  - `two auth users for one email is 409 'Akun ambigu. Periksa Supabase Auth.'`
  - `every PLATFORM_ERRORS code maps to its status and message`

- [ ] **Step 2: Jalankan dan pastikan gagal.** Perintah: `npm test -- --test-name-pattern=platform-manage` (atau `node --test test/platform-manage.test.cjs` setelah `npm run build`). Hasil yang diharapkan: FAIL.

- [ ] **Step 3: Implementasi.** Catatan cara:
  - Alur undangan, berurutan:
    1. Validasi input.
    2. `platform_request_lookup`. Bila ada, kembalikan respons tersimpan.
    3. `platform_find_auth_user`.
    4. Bila akun belum ada dan `PLATFORM_INVITES_ENABLED=true`, panggil `inviteByEmail`.
    5. Panggil `platform_add_member` dengan `p_invited`.
  - Bila Auth berhasil tetapi panggilan database gagal, akun Auth tetap ada tanpa membership. Mengulang dengan kunci yang sama akan menemukannya di langkah 3. Tulis ini sebagai komentar `shortcut:`.
  - Tambahkan `PLATFORM_INVITES_ENABLED=` ke `.env.example`, lengkap dengan komentar yang merujuk `SUPABASE_ADMIN_INVITE_REDIRECT_URL`.

- [ ] **Step 4: Tes route dengan database.** File `platform-manage-routes-database.test.cjs` memakai pola `platform-costs-routes-database.test.cjs`. Kasusnya: buat tenant, tambah pabrik, undang anggota dengan akun Auth tiruan yang sudah ada di `auth.users`, nonaktifkan, aktifkan, dan klik ganda dengan kunci yang sama. Setiap langkah menulis satu baris audit.

- [ ] **Step 5: Jalankan tes dan pastikan lulus.** Jalankan `npm test` dan tes database di PGlite.

- [ ] **Step 6: Commit** `feat(api): add platform tenant, factory, invitation and membership routes`

### Task 4: Admin, kelola tenant dan anggota

**Files:**
- Modify: `apps/admin/src/api/client.ts`, `apps/admin/src/api/platform.test.ts`
- Modify: `apps/admin/src/pages/TenantsPage.tsx`, `apps/admin/src/pages/TenantDetailPage.tsx`
- Create: `apps/admin/src/components/ActionDialog.tsx`
- Modify: `docs/admin-dashboard.md`

**Interfaces:**
- Consumes: route Task 3.
- Produces (dipakai Task 8):
  - `platformSend<T>(method: 'PUT' | 'POST', path, token, body, opts?: { idempotencyKey?: string; baseUrl?: string })`. Saat ini parameter kelima adalah `baseUrl`, jadi pemanggil di `CostsPage.tsx` ikut disesuaikan. Header `Idempotency-Key` dikirim bila ada.
  - `ActionDialog`: props `{title, confirmLabel, reasonRequired, fields?, onSubmit(values, reason, key) => Promise<void>}`.
    - Membuat satu `crypto.randomUUID()` setiap kali dialog dibuka, dan memakainya ulang saat pengguna mengulang setelah gagal.
    - Menampilkan `apiErrorMessage`.

- [ ] **Step 1: Tulis tes yang gagal** di `platform.test.ts`:
  - `platformSend POST sends Idempotency-Key header when given`
  - `platformSend surfaces 404 message`

  Pesan 404 sekarang dibaca seperti 400 dan 409.

- [ ] **Step 2: Jalankan dan pastikan gagal.** Perintah: `npm test` di `apps/admin`. Hasil yang diharapkan: FAIL.

- [ ] **Step 3: Implementasi.**
  - `platformSend`.
  - `ActionDialog`.
  - TenantsPage: tombol "Tenant baru" membuka form nama dan alasan.
  - TenantDetailPage:
    - "Tambah pabrik".
    - "Suspend"/"Aktifkan" untuk tenant dan per pabrik. Suspend menampilkan konfirmasi dengan alasan wajib.
    - Daftar anggota per pabrik dari `GET /platform/factories/:id/users`, dengan tombol "Nonaktifkan"/"Aktifkan".
    - Form "Undang anggota" berisi email, role owner/admin, dan alasan. Hasilnya menampilkan "Undangan terkirim." atau "Akun sudah ada; akses ditambahkan."
  - Setelah sukses, invalidasi query `['tenants']`, `['tenant', id]`, dan `['factory-users', id]` (sesuaikan dengan key yang sudah dipakai).
  - Tombol disembunyikan bila modul (`tenants` atau `users`) tidak ada di `me.modules`.

- [ ] **Step 4: Perbarui dokumentasi.** Tambahkan bagian "Fase 3A" di `docs/admin-dashboard.md`. Isinya:
  - Alur onboarding: tenant, pabrik, undang owner, lalu owner menerima email dan login di Flutter.
  - Variabel `PLATFORM_INVITES_ENABLED` dan `SUPABASE_ADMIN_INVITE_REDIRECT_URL`.
  - Arti suspend: jalur yang berhenti dan data yang tetap.
  - Urutan rilis: 052, grants, API, admin.

- [ ] **Step 5: Jalankan tes dan pastikan lulus.** Jalankan `npm test` dan `npm run build` di `apps/admin`.

- [ ] **Step 6: Commit** `feat(admin): manage tenants, factories and members`

## Bagian B. Paket, kuota, dan tagihan

### Task 5: Migrasi 053, paket, langganan, kuota, overage, tagihan, dan pengaturan

**Files:**
- Create: `apps/api/migrations/053_platform_plans.sql`
- Modify: `apps/api/scripts/database-runtime-grants.sql`
- Create: `apps/api/test/integration/platform-plans-database.test.cjs`

**Interfaces:**
- Consumes: `platform_request_replay`/`remember` (Task 1), `usage_monthly` (050), `report_exports`.
- Produces:
  - Tabel:
    - `sobatnira.plans`
      - Kolom: `id uuid PK DEFAULT gen_random_uuid()`, `code text UNIQUE CHECK (code ~ '^[A-Z0-9_]{2,30}$')`, `name text` 1–100, `note_quota int CHECK (>0)`, `ai_report_quota int CHECK (>=0)`, `monthly_price numeric(18,2) CHECK (>=0)`, `overage_note_price numeric(18,2) CHECK (>=0)`, `is_active boolean DEFAULT true`, `created_at`, `updated_at`.
    - `sobatnira.factory_subscriptions`
      - Kolom: `id uuid PK`, `tenant_id`, `factory_id` (FK komposit ke `factories(tenant_id,id)`), `plan_id` FK `plans`, `status text CHECK IN ('TRIAL','ACTIVE','ENDED')`, `starts_on date`, `ends_on date NULL CHECK (ends_on >= starts_on)`, `created_by` FK `platform_admins`, `created_at`.
      - Indeks unik parsial `(factory_id) WHERE status <> 'ENDED'`.
    - `sobatnira.quota_alerts`
      - Kolom: `factory_id`, `period date`, `kind text CHECK IN ('NOTE','AI_REPORT')`, `threshold int`, `used int`, `quota int`, `created_at`.
      - `PRIMARY KEY (factory_id, period, kind, threshold)`.
    - `sobatnira.overage_records`
      - Kolom: `factory_id`, `period date`, `plan_id`, `note_quota`, `notes_used`, `overage_notes`, `overage_note_price`, `amount numeric(18,2)`, `updated_at`.
      - `PRIMARY KEY (factory_id, period)`.
    - `sobatnira.invoices`
      - Kolom: `id uuid PK`, `number text UNIQUE`, `tenant_id`, `factory_id`, `period date` (hari pertama bulan), `amount numeric(18,2) CHECK (>=0)`, `status text CHECK IN ('DRAFT','ISSUED','PAID','VOID') DEFAULT 'DRAFT'`, `issued_at`, `paid_at`, `note text` ≤1000, `created_by`, `created_at`, `updated_at`.
      - Sequence `sobatnira.invoice_number_seq`.
  - Seed: `platform_settings ('quota_warning_percent', '80') ON CONFLICT DO NOTHING`.
  - Langganan berjalan untuk tanggal Jakarta `d` (dipakai di semua fungsi): `status IN ('TRIAL','ACTIVE') AND starts_on <= d AND (ends_on IS NULL OR ends_on >= d)`.
  - Level kuota per jenis:
    - `EXCEEDED` bila `used >= quota`.
    - `WARNING` bila `used * 100 >= quota * quota_warning_percent`.
    - `NULL` bila belum mencapai keduanya.
    - Level pabrik = level terburuk dari nota dan laporan AI.
  - Pemakaian dalam periode bulan:
    - Nota = `usage_monthly` `NOTE_APPROVED` bulan itu.
    - Laporan AI = `count(*)` `report_exports` dengan `delivery_target IS NOT NULL` dan `created_at` di bulan Jakarta itu.
  - Fungsi baca (STABLE):
    - `platform_plans()`: mengembalikan TABLE kolom paket.
    - `platform_quota(p_month date) RETURNS jsonb`
      - Bentuk: `{"items":[{tenantId, tenantName, factoryId, factoryName, plan: {id,code,name}|null, status, notes:{used,quota}, aiReports:{used,quota}, overageNotes, level}]}`.
      - Mencakup semua pabrik aktif. `plan` null dan `level` null bila pabrik tidak punya langganan berjalan pada tanggal terakhir bulan itu, atau hari ini bila bulan berjalan.
    - `factory_quota(p_tenant uuid, p_factory uuid, p_month date) RETURNS jsonb`: satu item dengan bentuk yang sama, tanpa nama tenant.
    - `ai_report_quota_left(p_tenant uuid, p_factory uuid) RETURNS int`: `NULL` bila tidak ada langganan berjalan hari ini; selain itu `greatest(quota - used bulan berjalan, 0)`.
    - `platform_invoices(p_month date, p_tenant uuid) RETURNS TABLE(...)`: parameter null berarti semua.
    - `platform_settings_list() RETURNS TABLE(key text, value jsonb, updated_at timestamptz, updated_by_email text)`.
  - Fungsi tulis memakai pola Task 1 (`p_actor, p_key, p_hash, ...`). Format tiap baris: fungsi, parameter, perilaku, galat, aksi audit.
    - `platform_save_plan`
      - Parameter: `p_id uuid` (null = buat), `p_code`, `p_name`, `p_note_quota int`, `p_ai_report_quota int`, `p_monthly_price numeric`, `p_overage_note_price numeric`, `p_is_active boolean`, `p_reason`.
      - Galat: `PLAN_NOT_FOUND`, `CODE_TAKEN`.
      - Audit: `PLAN_CREATED` / `PLAN_UPDATED`.
    - `platform_subscribe_factory`
      - Parameter: `p_factory`, `p_plan`, `p_status` (`TRIAL`|`ACTIVE`), `p_starts_on date`, `p_ends_on date`, `p_reason`.
      - Perilaku: langganan non-`ENDED` sebelumnya menjadi `ENDED` dengan `ends_on = p_starts_on - 1` bila lebih awal dari `ends_on`-nya. Setelah itu langganan baru disisipkan.
      - Galat: `FACTORY_NOT_FOUND`, `PLAN_NOT_FOUND`, `PLAN_INACTIVE`.
      - Audit: `SUBSCRIPTION_SET`.
    - `platform_create_invoice`
      - Parameter: `p_factory`, `p_period date`, `p_amount numeric`, `p_note`, `p_reason`.
      - Perilaku: status `DRAFT`, nomor dibuat dari sequence.
      - Galat: `FACTORY_NOT_FOUND`.
      - Audit: `INVOICE_CREATED`.
    - `platform_update_invoice`
      - Parameter: `p_id`, `p_status`, `p_amount`, `p_note`, `p_paid_at timestamptz`, `p_reason`.
      - Transisi yang sah: `DRAFT→ISSUED` (mengisi `issued_at`), `ISSUED→PAID` (mengisi `paid_at`, default `now()`), `DRAFT|ISSUED→VOID`. `amount` hanya bisa diubah saat `DRAFT`. Selain itu `INVALID_TRANSITION`.
      - Galat: `INVOICE_NOT_FOUND`, `INVALID_TRANSITION`.
      - Audit: `INVOICE_UPDATED`, metadata `{from, to}`.
    - `platform_set_setting`
      - Parameter: `p_setting text`, `p_value jsonb`, `p_reason`.
      - Kunci dan rentang integer yang sah: `inactive_factory_days` 1–90, `photos_per_note_alarm` 1–20, `stuck_job_minutes` 1–240, `quota_warning_percent` 50–99. Selain itu `INVALID_SETTING`.
      - Audit: `SETTING_SET`, metadata `{key, from, to}`.
  - Evaluasi kuota:
    - `platform_quota_evaluate(p_month date) RETURNS int`: VOLATILE, mengambil `pg_advisory_xact_lock(1397637710, 53)`. Untuk setiap pabrik dengan langganan berjalan di bulan itu:
      - Menyisipkan `quota_alerts` untuk setiap ambang (`quota_warning_percent` dan 100) yang sudah dicapai, per jenis, dengan `ON CONFLICT DO NOTHING`.
      - Meng-upsert `overage_records` bila `notes_used > note_quota`, dengan `amount = overage_notes * overage_note_price`.
      - Mengembalikan jumlah peringatan baru.

- [ ] **Step 1: Tulis tes yang gagal** di `platform-plans-database.test.cjs`. Isi `usage_monthly` langsung dengan baris sintetis.
  - `quota exactly reached: one 100 alert and one warning alert, no overage row`
  - `quota + 1: overage_notes 1 and amount = overage_note_price`
  - `evaluate twice inserts no duplicate alerts`
  - `approval at 2026-11-30T18:00Z counts in period 2026-12-01` (lewat penyapuan 050 dan rekap, menurut Review Focus 4)
  - `factory without a running subscription has plan null, level null and no alerts`
  - `ai_report_quota_left counts only report_exports with delivery_target this Jakarta month and is NULL without subscription`
  - `subscribing again ends the previous subscription the day before`
  - `invoice transitions: DRAFT→ISSUED→PAID ok; PAID→VOID is INVALID_TRANSITION; amount change after ISSUED is INVALID_TRANSITION`
  - `invoice numbers are SN-YYYYMM-00001 style and unique`
  - `set_setting rejects quota_warning_percent 100 and unknown keys with INVALID_SETTING`
  - `every write writes one audit row and replays with the same key`
  - `anon and authenticated have no EXECUTE on any new function`

- [ ] **Step 2: Jalankan dan pastikan gagal.** Hasil yang diharapkan: FAIL.

- [ ] **Step 3: Tulis migrasi 053.**

- [ ] **Step 4: Jalankan tes dan pastikan lulus.**

- [ ] **Step 5: Commit** `feat(api): add plans, subscriptions, quota, overage, invoices and settings functions`

### Task 6: Evaluasi kuota di job, batas keras laporan agen, dan endpoint kuota owner

**Files:**
- Modify: `apps/api/src/platform/usage-capture.service.ts`, `apps/api/test/usage-capture.test.cjs`
- Modify: `apps/api/src/production/report-exports.ts`
- Modify: `apps/api/integrations/openclaw/index.mjs`, `apps/api/test/whatsapp-bridge.test.cjs`
- Create: `apps/api/src/quota/quota.controller.ts`, `apps/api/src/quota/quota.module.ts`, lalu daftarkan di `AppModule`
- Create: `apps/api/test/integration/quota-limit-database.test.cjs`

**Interfaces:**
- Consumes: `platform_quota_evaluate`, `ai_report_quota_left`, dan `factory_quota` dari Task 5.
- Produces:
  - `GET /tenants/:tenantId/factories/:factoryId/quota?month`: hanya untuk `@FactoryRoles('owner')`. Respons `{month, plan:{code,name}|null, notes:{used,quota}, aiReports:{used,quota}, overageNotes, level}`.
  - Galat laporan agen: `ConflictException('AI_REPORT_QUOTA_EXHAUSTED')`.

- [ ] **Step 1: Tulis tes yang gagal.**
  - `usage-capture.test.cjs`: `tick evaluates quota for every month from since to the current Jakarta month, and only the current month on backfill`.
  - `usage-capture.test.cjs`: `a failing quota evaluation is logged as usage_capture_failed and does not undo capture`. Evaluasi berjalan di transaksi terpisah setelah rekap.
  - `whatsapp-bridge.test.cjs`: `owner-agent 409 AI_REPORT_QUOTA_EXHAUSTED replies 'Kuota laporan AI bulan ini sudah terpakai. Laporan baru bisa dibuat lagi bulan depan atau setelah paket ditambah.'`
  - `quota-limit-database.test.cjs`:
    - `owner agent report request with delivery target is refused with AI_REPORT_QUOTA_EXHAUSTED when ai_report_quota_left is 0`
    - `the same messageId created before exhaustion still returns its report`
    - `Flutter export without target is not limited`
    - `factory without subscription is not limited`
    - `GET quota returns the shape for the owner and 403 for an admin`

- [ ] **Step 2: Jalankan dan pastikan gagal.**

- [ ] **Step 3: Implementasi.**
  - Di `request()`, cek kuota hanya bila `target` ada, dan dilakukan setelah pencarian `previous` (replay), sebelum snapshot laporan dibuat.
  - Tulis komentar `shortcut: dua permintaan bersamaan di kuota terakhir bisa sama-sama lolos; kunci per pabrik bila overage laporan menjadi masalah`.
  - Di bridge, sisipkan pemetaan `reason === 'AI_REPORT_QUOTA_EXHAUSTED'` sebelum cabang `result.status === 409`.

- [ ] **Step 4: Jalankan tes dan pastikan lulus.** Jalankan `npm test` dan tes database di PGlite.

- [ ] **Step 5: Commit** `feat(api): evaluate quotas, cap owner-agent AI reports and expose owner quota`

### Task 7: Route paket, langganan, kuota, tagihan, dan pengaturan

**Files:**
- Create: `apps/api/src/platform/platform-plans.controller.ts`, `apps/api/src/platform/platform-plans.repository.ts`
- Modify: `apps/api/src/platform/platform.module.ts`
- Create: `apps/api/test/platform-plans.test.cjs`, `apps/api/test/integration/platform-plans-routes-database.test.cjs`

**Interfaces:**
- Consumes: `platform-write.ts` (Task 3) dan fungsi Task 5.
- Produces (dipakai Task 8). Uang selalu berupa string 2 desimal dan tanggal `YYYY-MM-DD`.
  - Paket (modul `plans`):
    - `GET /platform/plans` → `{items: Plan[]}`, dengan `Plan = {id, code, name, noteQuota, aiReportQuota, monthlyPrice, overageNotePrice, isActive}`.
    - `POST /platform/plans`: body `{code, name, noteQuota, aiReportQuota, monthlyPrice, overageNotePrice, reason?}`, respons `Plan`.
    - `PUT /platform/plans/:id`: body sama ditambah `isActive`, respons `Plan`.
  - Langganan dan kuota (modul `plans`):
    - `POST /platform/factories/:id/subscriptions`: body `{planId, status, startsOn, endsOn?, reason?}`, respons `{ok}`.
    - `GET /platform/quota?month` → `{month, items}`, bentuk `platform_quota`.
  - Tagihan (modul `plans`):
    - `GET /platform/invoices?month&tenantId` → `{items: Invoice[]}`.
    - `POST /platform/invoices`: body `{factoryId, period: 'YYYY-MM', amount, note?, reason?}`.
    - `PUT /platform/invoices/:id`: body `{status?, amount?, note?, paidAt?, reason?}`.
  - Pengaturan (modul `system`):
    - `GET /platform/settings` → `{items}`.
    - `PUT /platform/settings/:key`: body `{value, reason?}`.
  - Validasi tambahan, semuanya 400:
    - Kuota bilangan bulat: `Kuota tidak valid.`
    - Harga desimal ≥ 0 dengan paling banyak 2 desimal, menerima koma: `Harga tidak valid.`
    - Tanggal: `Tanggal tidak valid.`
    - Status langganan: `Status tidak valid.`
    - Periode memakai `parseMonth`.

- [ ] **Step 1: Tulis tes unit yang gagal** untuk validasi dan pemetaan repository:
  - `money columns are 2-decimal strings`
  - `quota item without plan keeps plan null`
  - `missing Idempotency-Key is 400 on every POST/PUT`

- [ ] **Step 2: Jalankan dan pastikan gagal.**

- [ ] **Step 3: Implementasi.**

- [ ] **Step 4: Tes route dengan database.** Alurnya: buat paket, langganankan pabrik, panggil `GET /platform/quota`, buat tagihan, lalu ubah statusnya. Setiap langkah tercatat di audit.

- [ ] **Step 5: Jalankan tes dan pastikan lulus.**

- [ ] **Step 6: Commit** `feat(api): add plan, quota, invoice and settings routes`

### Task 8: Admin, layar Paket, Kuota, Tagihan, dan Pengaturan

**Files:**
- Modify: `apps/admin/src/routes.ts`, `apps/admin/src/routes.test.ts`, `apps/admin/src/App.tsx`, `apps/admin/src/api/types.ts`
- Create: `apps/admin/src/pages/PlansPage.tsx`, `QuotaPage.tsx`, `InvoicesPage.tsx`, `SettingsPage.tsx`
- Modify: `apps/admin/src/pages/TenantDetailPage.tsx` (paket per pabrik)
- Modify: `docs/admin-dashboard.md`

**Interfaces:**
- Consumes: route Task 7, `platformSend` dan `ActionDialog` (Task 4), `fmtRupiah`, `fmtMonth`, `DataTable`.
- Produces: route `plans`, `quota`, `invoices`, `settings`.
  - NAV Bisnis: Biaya, Paket (`plans`), Kuota (`plans`), Tagihan (`plans`).
  - NAV Operasional: Pengaturan (`system`).

- [ ] **Step 1: Tulis tes yang gagal** di `routes.test.ts`:
  - `parseRoute accepts plans, quota, invoices, settings`
  - `NAV lists Paket, Kuota, Tagihan under Bisnis and Pengaturan under Operasional`

- [ ] **Step 2: Jalankan dan pastikan gagal.**

- [ ] **Step 3: Implementasi.**
  - **Paket:** tabel paket dengan form buat dan ubah lewat `ActionDialog`, dan sakelar aktif.
  - **Kuota:**
    - Bulan dipilih seperti di UsagePage.
    - Tabel per pabrik: paket, `used / quota` nota dan laporan AI, overage, serta badge level ("Hampir habis" untuk `WARNING`, "Terlampaui" untuk `EXCEEDED`).
    - Ekspor CSV.
    - Aksi "Buat tagihan" mengisi jumlah awal = `monthlyPrice + overageNotes × overageNotePrice`.
  - **Tagihan:** daftar per bulan dan tenant, dengan tombol transisi sesuai status (Terbitkan, Tandai lunas, Batalkan) dan ubah jumlah saat `DRAFT`.
  - **Pengaturan:** empat setting dengan nilai dan rentangnya, dan tautan ke Bisnis › Biaya untuk tarif.
  - **TenantDetailPage:** per pabrik tampil "Paket: <nama> (<status>)" dengan aksi "Atur paket".

- [ ] **Step 4: Perbarui dokumentasi.** Tambahkan bagian "Fase 3B" di `docs/admin-dashboard.md`. Isinya:
  - Arti langganan berjalan, ambang peringatan, overage, dan batas laporan AI agen owner (Keputusan 5–7).
  - Tagihan manual tanpa payment gateway.
  - Urutan rilis: 053, grants, API, admin, lalu APK.

- [ ] **Step 5: Jalankan tes dan pastikan lulus.** Jalankan `npm test` dan `npm run build`.

- [ ] **Step 6: Commit** `feat(admin): add plans, quota, invoices and settings pages`

### Task 9: Flutter, banner kuota owner

**Files:**
- Create: `apps/mobile/lib/features/beranda/quota_banner.dart`
- Modify: halaman beranda owner (`apps/mobile/lib/features/beranda/home_page.dart` atau `beranda_page.dart`, di tempat ringkasan owner tampil)
- Create: `apps/mobile/test/features/beranda/quota_banner_test.dart`

**Interfaces:**
- Consumes: `GET /tenants/:tenantId/factories/:factoryId/quota` (Task 6), lewat `ReviewApi.getProduction([...scope.basePath, 'quota'])`.
- Produces: `QuotaBanner({required Future<Map<String, dynamic>> Function() load})`, supaya bisa diuji tanpa HTTP.

- [ ] **Step 1: Tulis tes widget yang gagal:**
  - `shows nothing when level is null or load fails`
  - `WARNING shows 'Pemakaian nota bulan ini sudah 85% dari kuota paket.'` (persen dibulatkan ke bawah dari `used/quota`)
  - `EXCEEDED notes shows 'Kuota nota bulan ini sudah terlampaui. Nota tetap diterima dan kelebihannya dicatat.'`
  - `aiReports used >= quota adds 'Kuota laporan AI bulan ini sudah habis.'`

- [ ] **Step 2: Jalankan dan pastikan gagal.** Perintah: `flutter test test/features/beranda/quota_banner_test.dart`.

- [ ] **Step 3: Implementasi.** Banner hanya dipasang untuk `scope.role == 'owner'` dan mode live (`api != null`). Mode demo tidak menampilkannya.

- [ ] **Step 4: Jalankan tes dan pastikan lulus.** Jalankan `flutter analyze` dan `flutter test`.

- [ ] **Step 5: Commit** `feat(mobile): show owner quota banner`

## Kriteria terima Fase 3 dan bukti

Format tiap baris: kriteria, lalu bukti.

- **Tenant baru sampai owner menerima undangan dan login di Flutter, tanpa SQL manual.**
  - Tes route Task 3 (buat tenant, pabrik, dan undangan).
  - Alur penerimaan undangan Flutter yang sudah ada (027).
  - Uji manual setelah rilis, dengan `PLATFORM_INVITES_ENABLED=true`.
- **Undangan gagal tidak meninggalkan membership:** tes unit Task 3 (`inviteByEmail failure ...`) dan Review Focus 2.
- **Pabrik yang di-suspend tidak bisa mengirim intake baru lewat WhatsApp, review, maupun ekspor, dan data lama tetap ada:** `factory-suspension-database.test.cjs` (Task 2).
- **Nota ke-(kuota+1) tetap diterima dan tercatat sebagai overage:** Task 5 (`quota + 1`). Intake tidak menyentuh tabel kuota.
- **Laporan AI ditolak dengan pesan yang jelas setelah kuotanya habis:** Task 6 (`quota-limit-database` dan bridge).
