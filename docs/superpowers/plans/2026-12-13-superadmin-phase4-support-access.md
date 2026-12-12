# Superadmin Fase 4 "Izin akses support" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Support bisa membaca nota, foto, laporan produksi, dan margin sebuah pabrik hanya selama owner pabrik itu memberi izin aktif. Owner bisa melihat siapa membuka data apa dan kapan.

**Architecture:**
- Migrasi 054 menambah `support_access_requests`, `support_access_grants`, dan fungsi definer untuk owner dan superadmin. Fungsi `support_open` memeriksa izin aktif dan mencatat audit `support.view` di satu panggilan.
- NestJS menambah `SupportModule`:
  - Route owner di `tenants/:tenantId/factories/:factoryId/support-*`.
  - Route superadmin di `/platform/factories/:id/support*` dan `/platform/support/:factoryId/*`.
  - Route baca support memakai ulang kode baca yang sudah ada (`Review`, `Batches`) dengan identitas owner pemberi izin. Superadmin melihat persis apa yang dilihat owner itu, read-only.
- `apps/admin` menambah halaman Support per pabrik. Flutter owner menambah bagian Pengaturan › Akses support.

**Tech Stack:** PostgreSQL (Supabase), NestJS, React 19 + Vite, TanStack Query 5, Vitest, `node:test`, Flutter.

**Spec:** [PRD final dan rencana induk](2026-12-10-superadmin-master-plan.md), bagian "Fase 4. Izin akses support" dan "Aturan yang berlaku di semua fase".

## Keputusan rencana ini

1. **Baca sebagai owner pemberi izin.**
   - Route support memanggil `Review.list`, `Review.detail`, `Review.asset`, `Batches.productionReport`, dan `Batches.report` dengan `userId` = `granted_by` dari izin aktif.
   - Akibatnya, cek pabrik dan tenant aktif tetap berlaku. Bila owner pemberi izin dinonaktifkan, izinnya ikut tidak berlaku.
   - Pembacaan dijalankan di dalam `asFactoryUser(ownerId, factoryId, ...)`, sehingga isolasi pabrik bertanda tangan di database (migrasi 037) tetap berlaku untuk pabrik itu saja. `support_open` dipanggil lebih dulu dengan identitas superadmin.
   - Tidak ada query baca baru untuk data mitra.
2. **Foto dialirkan lewat API, bukan URL bertanda tangan.**
   - Rencana induk menyebut URL bertanda tangan berumur pendek. Jalur foto Flutter sekarang mengalirkan byte lewat API dengan `Cache-Control: private, no-store`, dan route support memakai cara yang sama.
   - Dengan cara ini, kunci objek R2 tidak pernah keluar dari server. Setiap tampilan foto juga diperiksa izinnya dan diaudit.
3. **Satu izin aktif per pabrik.** Memberi izin baru mengakhiri izin aktif sebelumnya (`revoked_by` = owner yang memberi). Klik ganda di Flutter tidak menghasilkan dua izin aktif.
4. **Kedaluwarsa permintaan dihitung saat dibaca.** Permintaan `PENDING` yang `expires_at`-nya (dibuat + 72 jam) sudah lewat ditampilkan sebagai `EXPIRED`. Menyetujui atau menolaknya menghasilkan `REQUEST_CLOSED`. Tidak ada job tambahan.
5. **Superadmin hanya boleh punya satu permintaan terbuka per pabrik.** Permintaan baru saat masih ada yang `PENDING` dan belum kedaluwarsa ditolak dengan `REQUEST_PENDING`.
6. **Audit.**
   - Aksi superadmin dicatat di `platform_audit_events`: `SUPPORT_REQUESTED` dan `support.view`. Metadata `support.view` berisi `{source, ref, grantId}`.
   - Aksi owner tercatat di baris izin dan permintaan (`granted_by`, `revoked_by`, `decided_by`), karena `platform_audit_events.actor_user_id` mewajibkan superadmin.
7. **Tanpa izin = 403 yang sama untuk semua kasus.** Pabrik tidak ada, izin tidak ada, izin kedaluwarsa, dan izin dicabut semuanya mengembalikan `403 Izin akses support tidak aktif.` Detail nota atau foto dari pabrik lain mengembalikan 404 yang sama dengan nota yang tidak ada.
8. **Sumber nota hanya jalur WhatsApp/OCR** (`review-tasks`). Jalur `intake_documents` sintetis tidak dibuka.
9. **Route owner dan idempotensi.**
   - Route owner memakai `@FactoryRoles('owner')`, dan fungsi DB memeriksa ulang bahwa pemanggilnya owner aktif pabrik itu.
   - Admin pabrik ditolak 403 oleh guard. Bila guard terlewati, fungsi DB menjawab `NOT_OWNER`.
   - Aksi owner tidak memakai `Idempotency-Key`: memberi izin ulang aman karena keputusan 3, dan mencabut ulang tidak mengubah apa pun.
10. **Teks persetujuan owner sementara.** Teksnya: "Tim SobatNira dapat melihat nota, foto nota, laporan produksi, dan margin pabrik ini tanpa bisa mengubahnya. Setiap akses tercatat di riwayat." Teks final masih menunggu keputusan tim dan legal (keputusan terbuka di rencana induk).

## Global Constraints

- Migrasi baru `apps/api/migrations/054_support_access.sql`. Pola 052: tabel di skema `sobatnira`, RLS aktif, `REVOKE ALL ... FROM PUBLIC, anon, authenticated`, fungsi `SECURITY DEFINER SET search_path=pg_catalog,pg_temp`, grant `EXECUTE` ke `sobatnira_app` di blok `DO`, dan signature yang sama di `apps/api/scripts/database-runtime-grants.sql`.
- Fungsi mengembalikan `{"error": KODE}`, bukan `RAISE`. Kode baru di `PLATFORM_ERRORS`:
  - `NOT_OWNER` 403 `Hanya owner pabrik yang bisa mengatur akses support.`
  - `GRANT_NOT_FOUND` 404 `Izin tidak ditemukan.`
  - `REQUEST_NOT_FOUND` 404 `Permintaan tidak ditemukan.`
  - `REQUEST_CLOSED` 409 `Permintaan ini sudah dijawab atau kedaluwarsa.`
  - `REQUEST_PENDING` 409 `Masih ada permintaan yang menunggu jawaban owner.`
- Durasi hanya `24h` atau `7d`. Selain itu: 400 `Durasi tidak valid.`
- Alasan permintaan superadmin wajib (`requiredReason`).
- Semua route support superadmin memakai `@PlatformOnly('support-access')`, metode `GET`, dan header `Cache-Control: private, no-store`.
- Verifikasi: `npm test` di `apps/api`, `npm test` dan `npm run build` di `apps/admin`, `flutter analyze` dan `flutter test` di `apps/mobile`. Tes DB hanya di PostgreSQL loopback sekali pakai.

## Review Focus

1. **Izin dicabut di tengah sesi.** Request berikutnya langsung 403, tanpa cache server. Diuji di Task 1 (`support_open` setelah revoke) dan Task 2 (route).
2. **Owner pemberi izin dinonaktifkan.** Izinnya tidak lagi membuka data. Diuji di Task 1.
3. **Detail nota dari pabrik lain milik owner yang sama.** Ditolak 404 walau izin aktif untuk pabrik pertama. Diuji di Task 2.
4. **Pemberian izin ganda.** Hanya satu izin aktif, dan mencabutnya menutup akses. Diuji di Task 1.
5. **Admin pabrik.** Admin pabrik tidak bisa memberi, menyetujui, atau mencabut izin. Diuji di Task 1 (`NOT_OWNER`) dan Task 2 (metadata guard).

---

### Task 1: Migrasi 054 dan uji database

**Files:**
- Create: `apps/api/migrations/054_support_access.sql`
- Modify: `apps/api/scripts/database-runtime-grants.sql`
- Create: `apps/api/test/integration/support-access-database.test.cjs`

**Interfaces (SQL, dipakai Task 2):**
- Tabel `sobatnira.support_access_requests(id uuid PK DEFAULT gen_random_uuid(), tenant_id, factory_id, requested_by uuid REFERENCES platform_admins, reason text NOT NULL (1–1000), status text CHECK IN ('PENDING','APPROVED','REJECTED'), created_at, expires_at = created_at + 72h, decided_at, decided_by uuid)`.
- Tabel `sobatnira.support_access_grants(id uuid PK, tenant_id, factory_id, granted_by uuid NOT NULL, request_id uuid NULL REFERENCES support_access_requests, duration text CHECK IN ('24h','7d'), starts_at, expires_at, revoked_at, revoked_by)`. Ditambah indeks `(factory_id, expires_at DESC)`.
- Owner. Semua fungsi di bawah memeriksa bahwa pemanggil adalah owner aktif lewat syarat yang sama dengan `ACTIVE_ACCESS_SQL` plus `role='owner'`. Bila bukan, hasilnya `{"error":"NOT_OWNER"}`.
  - `support_owner_grant(p_owner uuid, p_tenant uuid, p_factory uuid, p_duration text, p_request uuid) → jsonb`
    - Sukses: `{ok, grantId, expiresAt}`.
    - Mengunci baris pabrik `FOR UPDATE` dan mengakhiri izin aktif sebelumnya.
    - Bila `p_request` diisi: permintaan harus `PENDING`, belum kedaluwarsa, dan dari pabrik yang sama. Statusnya lalu menjadi `APPROVED`. Bila tidak memenuhi: `REQUEST_NOT_FOUND` atau `REQUEST_CLOSED`.
  - `support_owner_revoke(p_owner, p_tenant, p_factory, p_grant uuid) → jsonb`
    - Sukses: `{ok, changed}`.
    - Galat: `GRANT_NOT_FOUND`.
  - `support_owner_reject(p_owner, p_tenant, p_factory, p_request uuid) → jsonb`
    - Sukses: `{ok}`.
    - Galat: `REQUEST_NOT_FOUND`, `REQUEST_CLOSED`.
  - `support_owner_state(p_owner, p_tenant, p_factory) → jsonb`
    - Isi: `{active: {id, grantedAt, expiresAt, duration} | null, requests: [{id, requestedBy (email), reason, createdAt, expiresAt}] (hanya PENDING yang belum kedaluwarsa)}`.
  - `support_owner_history(p_owner, p_tenant, p_factory) → jsonb`
    - Isi: `{items: [{at, kind, actor, detail}]}`, 100 terbaru, gabungan dari tiga sumber:
      - `support.view` (actor = email superadmin, `detail` = `metadata.source`).
      - Izin diberi atau dicabut.
      - Permintaan masuk, disetujui, atau ditolak.
- Superadmin:
  - `platform_support_request(p_actor, p_key, p_hash, p_factory, p_reason) → jsonb`
    - Idempoten (pola 052).
    - Sukses: `{ok, requestId}`.
    - Galat: `FACTORY_NOT_FOUND`, `REQUEST_PENDING`.
    - Audit: `SUPPORT_REQUESTED`.
  - `platform_support_status(p_factory uuid) → jsonb`
    - Isi: `{active: {id, grantedBy (email), expiresAt} | null, requests: 20 terbaru dengan status efektif}`.
  - `support_open(p_actor uuid, p_factory uuid, p_source text, p_ref text) → jsonb`
    - Bila izin aktif dan owner pemberinya masih owner aktif: mencatat audit `support.view` dengan metadata `{source, ref, grantId}` lalu mengembalikan `{tenantId, factoryId, ownerId, grantId, expiresAt}`.
    - Bila tidak: mengembalikan `NULL` tanpa audit.

- [ ] **Step 1: Tulis tes DB.** Ikuti pola `platform-plans-database.test.cjs`, dengan fixture tenant, pabrik, owner, admin, dan superadmin di `auth.users`. Kasus yang diuji:
  - Grant oleh owner, lalu `support_open` mengembalikan `ownerId` dan menambah satu audit `support.view`.
  - `support_open` tanpa izin dan setelah izin dicabut mengembalikan `NULL` dan tidak menambah audit.
  - `support_open` saat `expires_at` sudah lewat (izin diisi langsung dengan waktu lampau) mengembalikan `NULL`.
  - Grant dua kali menyisakan satu izin aktif, dan revoke izin terakhir menutup akses.
  - Admin pabrik: grant, revoke, dan reject mengembalikan `NOT_OWNER`.
  - Owner yang `factory_memberships.is_active=false` membuat `support_open` mengembalikan `NULL`.
  - Permintaan: kedua kali menghasilkan `REQUEST_PENDING`. Kunci idempotensi yang sama mengembalikan respons yang sama. Approve menghasilkan grant dengan `request_id`.
  - Permintaan yang `created_at` dan `expires_at`-nya digeser ke masa lalu: approve menghasilkan `REQUEST_CLOSED`, dan status efektifnya `EXPIRED`.
  - Riwayat owner memuat `support.view` dengan email superadmin.
- [ ] **Step 2:** Jalankan tes dengan `DATABASE_URL` loopback. Hasil yang diharapkan: FAIL (fungsi belum ada).
- [ ] **Step 3:** Tulis migrasi 054 dan grant.
- [ ] **Step 4:** Jalankan tes. Hasil yang diharapkan: PASS. `test/integration/public-api-access-database.test.cjs` juga tetap PASS.
- [ ] **Step 5:** Commit `feat(api): add support access grants, requests and audited open`.

### Task 2: API owner dan superadmin

**Files:**
- Create: `apps/api/src/support/support.module.ts`, `support.repository.ts`, `support-owner.controller.ts`, `support-platform.controller.ts`
- Modify: `apps/api/src/platform/platform-write.ts` (kode galat baru), `apps/api/src/production/production.module.ts` (ekspor `Batches`), `apps/api/src/app.module.ts` (dua daftar import)
- Create: `apps/api/test/support.test.cjs`

**Interfaces:**
- Owner, di `tenants/:tenantId/factories/:factoryId`, `@FactoryRoles('owner')`:
  - `GET support-access` → `support_owner_state`
  - `POST support-access` `{duration}` → grant
  - `POST support-access/:grantId/revoke`
  - `GET support-access/history`
  - `POST support-requests/:requestId/approve` `{duration}`
  - `POST support-requests/:requestId/reject`
  - Semua POST mengembalikan 200.
- Superadmin, `@PlatformOnly('support-access')`:
  - `GET /platform/factories/:id/support` → status.
  - `POST /platform/factories/:id/support-requests` `{reason}`, dengan `Idempotency-Key`.
  - `GET /platform/support/:factoryId/notes?status&page` → `Review.list(ownerId, status ?? 'VALIDATED', page, 20, factoryId)`. Validasi status dan halaman sudah ada di `Review.list`.
  - `GET /platform/support/:factoryId/notes/:taskId` → `Review.detail`. Bila `factory_id` hasilnya berbeda dari `:factoryId`: 404 `Nota tidak ditemukan.`
  - `GET /platform/support/:factoryId/notes/:taskId/assets/:assetId` → `Review.asset`, dengan cek pabrik yang sama, lalu dialirkan seperti `MobileReviewController.asset`.
  - `GET /platform/support/:factoryId/production-report` → `Batches.productionReport(access, query)`.
  - `GET /platform/support/:factoryId/profit-report` → `Batches.report(access, query)`.
  - `access` = `{userId: ownerId, tenantId, tenantName: '', factoryId, factoryName: '', role: 'owner'}`.
  - Setiap route memanggil `SupportRepository.open(actor, factoryId, source, ref)` lebih dulu. Bila hasilnya `null`: 403 `Izin akses support tidak aktif.` `source` bernilai `notes`, `note`, `photo`, `production-report`, atau `profit-report`.

- [ ] **Step 1: Tulis tes unit** dengan repository dan service palsu. Kasus yang diuji:
  - Durasi tidak valid menghasilkan 400.
  - Alasan kosong menghasilkan 400 `Alasan wajib diisi.`
  - `Idempotency-Key` tidak valid menghasilkan 400.
  - `open` yang mengembalikan `null` menghasilkan 403, dan service baca tidak dipanggil.
  - Detail nota dari pabrik lain menghasilkan 404.
  - Service baca menerima `userId` = `ownerId`.
  - Semua handler di `SupportPlatformController` yang membaca data mitra adalah `GET` (dicek lewat metadata `path`/`method` Nest).
  - Metadata policy route owner adalah `{kind:'factory', roles:['owner']}`.
- [ ] **Step 2:** Jalankan `npm test`. Hasil yang diharapkan: FAIL.
- [ ] **Step 3:** Implementasikan.
- [ ] **Step 4:** Jalankan `npm test`. Hasil yang diharapkan: PASS.
- [ ] **Step 5:** Commit `feat(api): expose owner support access and audited support reads`.

### Task 3: Halaman Support di `apps/admin`

**Files:**
- Create: `apps/admin/src/pages/SupportPage.tsx`, `apps/admin/src/pages/SupportPage.test.tsx`
- Modify: `routes.ts` (rute `{name:'support', id}` → `#/support/<factoryId>`), `App.tsx`, `TenantDetailPage.tsx` (tautan "Akses support" per pabrik), `api/types.ts`

**Perilaku:**
- Status izin: aktif sampai kapan dan diberi siapa, atau "Belum ada izin aktif". Tersedia tombol "Minta akses" (`ActionDialog`, alasan wajib) dan daftar permintaan terbaru.
- Bila izin aktif, tampil tab Nota (daftar, detail field dan revisi, foto), Laporan produksi, dan Margin. Semua query memakai `gcTime: 0, staleTime: 0`.
- Foto diambil sebagai blob dengan header `Authorization`, lalu `URL.revokeObjectURL` dipanggil saat unmount.
- Bila ada respons 403: tampilkan "Izin akses support tidak aktif." dan hapus data yang sudah tampil.

- [ ] **Step 1:** Tulis tes Vitest:
  - `parseRoute('#/support/<id>')`.
  - Respons 403 dari daftar nota menampilkan pesan izin dan tidak menampilkan tabel.
- [ ] **Step 2:** Jalankan `npm test`. Hasil yang diharapkan: FAIL.
- [ ] **Step 3:** Implementasikan.
- [ ] **Step 4:** Jalankan `npm test && npm run build`. Hasil yang diharapkan: PASS.
- [ ] **Step 5:** Commit `feat(admin): add support access page`.

### Task 4: Flutter owner, Pengaturan › Akses support

**Files:**
- Create: `apps/mobile/lib/features/pengaturan/support_access_page.dart`, `apps/mobile/test/features/pengaturan/support_access_page_test.dart`
- Modify: `review_api.dart` (metode `supportAccess(scope, {method, path, body})`), `settings_demo.dart` (`SettingSection.support` dan entri), `home_page.dart` (hanya owner)

**Perilaku:**
- Teks persetujuan (keputusan 10).
- Tombol "Izinkan 24 jam" dan "Izinkan 7 hari".
- Bila izin aktif: kartu "Aktif sampai …" dengan tombol "Cabut".
- Daftar permintaan masuk dengan tombol Setujui (pilih durasi) dan Tolak.
- Riwayat akses: siapa, kapan, data apa.

- [ ] **Step 1:** Tulis tes widget dengan API palsu:
  - Halaman memuat state lalu menampilkan "Aktif sampai".
  - Ketuk "Cabut" memanggil revoke lalu memuat ulang.
  - Permintaan masuk tampil dengan alasan, dan "Tolak" memanggil reject.
- [ ] **Step 2:** Jalankan `flutter test test/features/pengaturan/support_access_page_test.dart`. Hasil yang diharapkan: FAIL.
- [ ] **Step 3:** Implementasikan.
- [ ] **Step 4:** Jalankan `flutter analyze` dan `flutter test`. Hasil yang diharapkan: PASS.
- [ ] **Step 5:** Commit `feat(mobile): let owners grant and revoke support access`.

### Task 5: Dokumen dan penutupan

- [ ] Perbarui `docs/admin-dashboard.md` (bagian Fase 4: route, urutan rilis 054 → API → admin/APK, teks persetujuan sementara).
- [ ] Tandai Fase 4 di rencana induk, termasuk penyimpangan dari keputusan 1–2.
- [ ] Jalankan semua verifikasi Global Constraints, lalu commit `docs(admin): tandai Fase 4 Izin akses support selesai`.
