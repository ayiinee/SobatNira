# PRD final dan rencana induk dashboard superadmin SobatNira

Status: disetujui untuk semua fase (0–5) pada 10 Desember 2026.

Spec: [desain dashboard superadmin](../specs/2026-12-10-superadmin-dashboard-design.md). Dokumen ini adalah turunan finalnya. Jika keduanya berbeda, dokumen ini yang berlaku. Pembaruan sesudah spec dicatat di bagian "Perubahan sejak spec".

Rencana yang sudah selesai: Fase 0 [superadmin-phase0-foundation](2026-12-10-superadmin-phase0-foundation.md), Fase 1 [superadmin-phase1-monitor](2026-12-10-superadmin-phase1-monitor.md), Fase 2 [superadmin-phase2-metering](2026-12-10-superadmin-phase2-metering.md), Fase 3 [superadmin-phase3-manage](2026-12-10-superadmin-phase3-manage.md), Fase 4 [superadmin-phase4-support-access](2026-12-13-superadmin-phase4-support-access.md), Fase 5 [superadmin-phase5-overview](2026-12-13-superadmin-phase5-overview.md), Fase 6 [superadmin-phase6-whatsapp-notify](2026-12-13-superadmin-phase6-whatsapp-notify.md).
Rencana rinci berikutnya: tidak ada fase berikutnya di rencana induk.

## Cara memakai dokumen ini

- Setiap fase punya cakupan, model data, endpoint, layar, titik instrumentasi, kriteria terima, dan ketergantungan.
- Sebelum fase dikerjakan, buat rencana tugas rinci per fase di `docs/superpowers/plans/` (pola Fase 0). Rencana rinci mengutip dokumen ini sebagai acuan.
- Dokumen pendukung (keputusan harga, tarif provider, desain UI, kebijakan privasi, dan lainnya) dicantumkan di bagian "Dokumen pendukung". Bila dokumen pendukung menetapkan angka atau aturan, angka itu mengalahkan contoh di sini.
- Nama tabel, kolom, dan endpoint di bawah adalah rancangan. Pembuat rencana rinci boleh menyesuaikan setelah membaca kode, selama perilaku dan kriteria terimanya tetap.

## Ringkasan produk

Dashboard web internal (`apps/admin`, React + Vite) untuk tim SobatNira. Tujuannya:

1. Memantau adopsi pabrik, kualitas AI/OCR, pemakaian, biaya, dan kesehatan sistem.
2. Mengelola tenant, pabrik, user tenant, paket, dan kuota tanpa SQL manual.
3. Mengukur biaya variabel per nota dan per tenant sebelum harga ditetapkan.
4. Memberi akses support ke data mitra hanya dengan izin owner, dengan audit yang bisa dilihat owner.

Prinsip: setiap metrik harus bisa memicu tindakan. Metrik yang tidak mengubah keputusan tidak dibangun.

Pengguna: satu peran `superadmin`. Pemetaan peran ke modul ada di kode NestJS agar bisa dipecah nanti.

## Aturan yang berlaku di semua fase

- Semua data lewat `/platform/*` di NestJS dengan policy `platform`: token Supabase valid, sesi AAL2, akun aktif di `platform_admins`, bukan anggota pabrik, izin modul, dan rate limit 120 request per 60 detik.
- Browser tidak pernah memegang `service_role` key dan tidak mengakses database atau Supabase selain Auth.
- Setiap aksi tulis dan setiap pembukaan data mitra memanggil `sobatnira.record_platform_audit` di transaksi yang sama dengan aksinya.
- Tabel baru: skema `sobatnira`, RLS aktif, `REVOKE` dari `PUBLIC`, `anon`, `authenticated`. Runtime role mendapat akses lewat fungsi `SECURITY DEFINER` atau grant di `apps/api/scripts/database-runtime-grants.sql`, mengikuti pola migrasi 047.
- Migrasi berversi di `apps/api/migrations`, nomor berikutnya mulai 048. Migrasi tidak pernah diubah setelah diterapkan di database bersama.
- Intake nota tidak pernah diblokir oleh kuota, status paket, atau kegagalan pencatatan pemakaian.
- Data agregat boleh dilihat tanpa izin. Isi nota, foto, laporan produksi, dan margin mitra hanya dengan izin owner yang aktif (Fase 4).
- Metrik nota diambil dari jalur WhatsApp/OCR nyata (`document_revisions`, `document_approvals`). Jalur `intake_documents` dengan `source='synthetic'` tidak dihitung.
- Angka harga, kuota, tarif, dan ambang peringatan disimpan sebagai data yang bisa diubah superadmin, tidak ditulis di kode.
- Urutan rilis setiap fase: migrasi, lalu API, lalu `apps/admin` atau APK.
- Verifikasi setiap fase: `npm test` di `apps/api`, `npm test` dan `npm run build` di `apps/admin`, serta `flutter analyze` dan `flutter test` bila Flutter berubah. Alur lintas layanan dicek dengan data sintetis.

## Perubahan sejak spec

- Migrasi 046 (`whatsapp_roles`) menambah `whatsapp_links`, `whatsapp_news`, dan `whatsapp_messages` untuk admin dan owner. Model kontak owner dan pesan keluar sekarang sudah ada. Pengiriman ringkasan izin akses dan peringatan kuota lewat WhatsApp tidak lagi diblokir oleh skema. Keputusan: dikirim lewat `whatsapp_messages` sebagai fitur opsional Fase 3 dan 4, dengan menghormati `muted` dan jam tenang. Bila bridge belum siap, peringatan tetap tampil di dashboard dan Flutter.
- Ledger database bersama berisi baris `045_production_read_cache.sql` tanpa file di repo. Runner tidak terganggu, tetapi preflight cutover bisa menandainya sebagai `unexpected`. Perlu diputuskan tim sebelum cutover produksi.

## Fase 0. Fondasi (selesai)

Sudah di `main` (c0b6fef) dan migrasi 046–047 sudah diterapkan ke database Supabase bersama pada 10 Desember 2026.

Isi: `platform_admins`, `platform_audit_events`, fungsi `platform_access` dan `record_platform_audit`, guard `platform` (AAL2, rate limit), `GET /platform/me`, kerangka `apps/admin` dengan login, daftar TOTP, verifikasi MFA, dan keluar. Job CI `admin`.

Sisa sebelum dipakai:

- Daftarkan akun superadmin pertama: buat user Supabase terpisah (bukan anggota pabrik), lalu `INSERT INTO sobatnira.platform_admins(user_id) VALUES ('<uuid>')`.
- Uji sekali alur login, daftar TOTP, verifikasi, lalu `/platform/me` dengan Supabase sungguhan.
- Tambahkan domain admin ke `CORS_ORIGINS` di Railway.
- Catatan kecil yang ditunda: header `Retry-After` pada 429, pesan 401/429 khusus di UI, langkah grants di `docs/admin-dashboard.md`, race dua tab saat daftar TOTP.

## Fase 1. Pantau (selesai)

Hasil: kondisi pilot terlihat dari data yang sudah ada. Tidak ada tabel bisnis baru dan tidak ada aksi tulis.

Catatan penyelesaian (10 Desember 2026): migrasi 048 dan 049 sudah diterapkan. Definisi yang dipertajam saat implementasi: job dianggap tertahan bila `QUEUED` melewati `stuck_job_minutes` atau lease `PROCESSING`/`SENDING` sudah habis; draf di funnel adopsi dihitung per dokumen. Kesehatan worker dan bridge WhatsApp baru terlihat lewat angka antrean.

Rencana rinci: [superadmin-phase1-monitor](2026-12-10-superadmin-phase1-monitor.md).

### Cakupan

1. **Tenant dan pabrik (baca).** Daftar tenant dengan pabrik, status aktif, tanggal dibuat, dan tanggal nota sah terakhir. Detail tenant berisi pabrik, anggota, dan riwayat audit platform.
2. **User tenant (baca).** Per pabrik: admin dan owner dari `factory_memberships`, akses review dari `review_memberships`, operator dari `operator_contacts`. Kolomnya status aktif dan aktivitas terakhir. Ketidakselarasan antara `factory_memberships` dan `review_memberships` ditandai.
3. **Adopsi.**
   - Pabrik aktif mingguan: minimal satu nota disahkan dalam 7 hari.
   - Aktivasi: jarak dari tenant dibuat sampai nota pertama disahkan.
   - Funnel per pabrik: foto diterima, draf OCR jadi, direvisi admin, disahkan.
   - Median waktu dari foto diterima sampai disahkan.
   - Ekspor laporan dan sesi agen owner per pabrik.
   - Daftar pabrik tanpa nota selama N hari.
4. **Kualitas AI/OCR.**
   - Persentase nota disahkan tanpa koreksi. Koreksi dihitung dari field `ADMIN_CORRECTION` dan `OPERATOR_CORRECTION`, ditampilkan terpisah.
   - Field yang paling sering dikoreksi, per tipe nota.
   - Tingkat gagal job OCR, latensi p50/p95, dan persentase fallback Gemini.
   - Rata-rata foto per nota disahkan, dengan alarm di atas batas wajar.
5. **System monitoring tipis.** Status API (`/health`), layanan AI, worker, dan bridge WhatsApp. Antrean job yang tertahan (`document_jobs`, `whatsapp_messages`, `report_exports`) dan job gagal terakhir. Tautan ke Railway dan Sentry.

### Model data

- Tabel `sobatnira.platform_settings(key text PK, value jsonb, updated_at, updated_by)` untuk ambang: `inactive_factory_days` (awal 3), `photos_per_note_alarm` (awal 4). Perubahan nilai diaudit. Kalau Fase 1 belum punya layar ubah, nilai diisi lewat migrasi dan layar ubah masuk Fase 3.
- Fungsi baca `SECURITY DEFINER` per kelompok metrik, atau view agregat yang hanya bisa dibaca runtime role. Fungsi ini hanya mengembalikan angka agregat dan identitas pabrik, tidak pernah isi nota.
- Tambahkan indeks bila `EXPLAIN` menunjukkan scan penuh pada `document_approvals(approved_at)` atau `document_revisions(document_id)`.

### Endpoint

- `GET /platform/tenants`, `GET /platform/tenants/:id`
- `GET /platform/factories/:id/users`
- `GET /platform/metrics/adoption?from&to`
- `GET /platform/metrics/ai-quality?from&to&documentType`
- `GET /platform/system/status`
- `GET /platform/audit?tenantId&from&to`

Semua endpoint membatasi rentang waktu (maksimal 180 hari) dan memakai paginasi berbasis cursor untuk daftar.

### Layar `apps/admin`

Navigasi empat area: Keamanan, Pelanggan, Operasional, Bisnis. Fase 1 mengisi:

- Pelanggan: daftar tenant, detail tenant, user tenant, adopsi.
- Operasional: kualitas AI, status sistem.
- Keamanan: log audit.

Pustaka: TanStack Query (sudah ada), TanStack Table + Virtual, ECharts. Komponen dasar memakai shadcn/ui atau setara. Setiap grafik punya tampilan tabel dan ekspor CSV.

### Kriteria terima

- Superadmin melihat semua tenant dan metrik di atas dari data sintetis tanpa SQL manual.
- Tidak ada respons Fase 1 yang memuat isi nota, foto, angka produksi per lot, atau margin.
- Data `source='synthetic'` tidak masuk metrik.
- Uji DB membuktikan runtime role hanya bisa membaca agregat lewat fungsi atau view yang disediakan.
- Halaman pertama dashboard terbuka di bawah 2 detik pada data pilot.

## Fase 2. Metering dan biaya (selesai)

Hasil: biaya per nota dan per tenant terukur.

Catatan penyelesaian (10 Desember 2026): migrasi 050 dan 051 sudah diterapkan. Penyimpangan yang disetujui: event dicatat oleh sapuan berkala `platform_usage_capture` atas tabel sumber (tiap 10 menit, aktif dengan `USAGE_CAPTURE_ENABLED=true`), bukan di transaksi kejadiannya, sehingga intake tidak pernah terhalang dan kontrak `apps/ai` tidak berubah. Sapuan mundur 2 hari dari event terakhir yang tercatat, jadi jeda karena job mati ikut tersapu. `GEMINI_CALL` memakai nilai terbesar dari `reread_attempts` dan jumlah respons terukur. Waktu notifikasi WhatsApp memakai `available_at` karena tabelnya tidak punya `created_at`. Tarif belum diisi.

Rencana rinci: [superadmin-phase2-metering](2026-12-10-superadmin-phase2-metering.md).

### Model data

- `sobatnira.usage_events`: `id`, `tenant_id`, `factory_id`, `kind`, `quantity numeric`, `idempotency_key text UNIQUE`, `occurred_at`, `source_ref jsonb`. Nilai `kind`:
  - Dihitung kuota: `NOTE_APPROVED`, `AI_REPORT`.
  - Dicatat sebagai biaya: `PHOTO`, `OCR_PAGE`, `GEMINI_CALL`, `GEMINI_TOKENS`, `WHATSAPP_MESSAGE`, `STORAGE_GB_DAY`.
- `sobatnira.cost_rates`: `kind`, `unit_cost numeric`, `currency`, `effective_from`. Riwayat dipertahankan, perubahan diaudit.
- `sobatnira.usage_monthly`: rekap per pabrik per bulan per `kind`, diisi ulang oleh job harian dan bisa dihitung ulang (idempoten).

### Aturan pencatatan

- `NOTE_APPROVED`: satu per dokumen yang pertama kali disahkan. Kunci idempotensi `note:<document_id>`. Revisi baru, foto pembaruan Nota Produksi, dan pengesahan ulang tidak menambah.
- `AI_REPORT`: satu per `report_exports` yang diminta lewat agen owner. Kunci `report:<export_id>`. Ekspor PDF dari layar Laporan Flutter tidak dihitung.
- Event biaya dicatat di titik terjadinya: penerimaan foto, attempt ekstraksi (`extraction_attempts`), panggilan fallback Gemini, pengiriman `whatsapp_messages`/`whatsapp_notices`, dan job storage harian.
- Pencatatan memakai `INSERT ... ON CONFLICT (idempotency_key) DO NOTHING` di transaksi yang sama dengan kejadiannya bila berada di database yang sama. Bila terjadi di `apps/ai`, hasilnya dibawa lewat kontrak yang sudah ada ke NestJS dan dicatat di sana.
- Kegagalan pencatatan tidak boleh menggagalkan intake. Untuk kejadian di luar transaksi utama, pakai outbox dan retry.
- Backfill dari data historis untuk `NOTE_APPROVED` dan `AI_REPORT` sejak awal pilot.

### Endpoint dan layar

- `GET /platform/usage?factoryId&month`, `GET /platform/costs?tenantId&month`, `GET/PUT /platform/cost-rates` (PUT diaudit).
- Layar Operasional › Usage: pemakaian per pabrik per bulan, dan grafik tren.
- Layar Bisnis › Biaya: biaya variabel per nota disahkan, per tenant per bulan, dan pengelolaan tarif.

### Kriteria terima

- Mengulang job, webhook, atau pengesahan yang sama tidak menggandakan `usage_events`.
- Angka `NOTE_APPROVED` bulan berjalan sama dengan jumlah dokumen yang pertama kali disahkan di bulan itu.
- Mematikan tabel `usage_events` (simulasi gagal tulis) tidak menghentikan intake.
- Perubahan kontrak `apps/ai` diverifikasi dengan data sintetis dari intake sampai `usage_events`.

## Fase 3. Kelola (selesai)

Hasil: onboarding, paket, dan kuota berjalan tanpa SQL manual.

Catatan penyelesaian (10 Desember 2026): migrasi 052 dan 053 sudah diterapkan. Penyimpangan yang disetujui: langganan berjalan ditentukan dari rentang tanggal, sehingga langganan yang diakhiri karena ganti paket tetap berlaku di tanggalnya sendiri, dan baris terbaru menang bila tumpang tindih. Respons kuota memuat `notesLevel` dan `aiLevel` selain `level` gabungan. Semua route tulis mengembalikan 200. Undangan akun baru aktif hanya dengan `PLATFORM_INVITES_ENABLED=true`.

Rencana rinci: [superadmin-phase3-manage](2026-12-10-superadmin-phase3-manage.md).

### Cakupan dan model data

1. **Tenant dan pabrik.** Buat tenant, tambah pabrik, suspend, dan aktifkan kembali lewat `is_active`. Wajib diperiksa dan diuji bahwa jalur WhatsApp, worker OCR, `review_memberships`, dan ekspor laporan ikut menghormati status suspend, bukan hanya API.
2. **User tenant.**
   - Undang owner atau admin: superadmin mengisi email, pabrik, dan role. NestJS memanggil Supabase Auth admin `inviteUserByEmail` dengan `service_role` key di server. Dalam satu transaksi, NestJS mengisi `tenant_memberships`, `factory_memberships`, dan `review_memberships`.
   - Undangan yang gagal dikirim tidak meninggalkan membership. Email yang sudah punya akun cukup ditambah membership-nya.
   - Nonaktifkan admin/owner: menutup `factory_memberships` dan `review_memberships` dalam satu transaksi, lalu mencabut sesi agen owner dan `whatsapp_links` user itu. Fungsi `revoke_factory_employee_channels` (046) mensyaratkan owner aktif sebagai pelaku, jadi superadmin butuh fungsi definer setara yang mencatat audit platform.
   - Operator dinonaktifkan lewat `operator_contacts` dengan audit yang sudah ada. Tidak ada impersonation.
3. **Paket dan langganan.**
   - `sobatnira.plans`: `code`, `name`, `note_quota`, `ai_report_quota`, `monthly_price`, `overage_note_price`, `is_active`.
   - `sobatnira.factory_subscriptions`: `factory_id`, `plan_id`, `status` (`TRIAL`, `ACTIVE`, `ENDED`), `starts_on`, `ends_on`. Maksimal satu yang aktif per pabrik.
4. **Kuota.**
   - Status kuota per pabrik dihitung dari `usage_monthly` dibanding paket aktif.
   - Peringatan di 80% dan 100%, tersimpan di `sobatnira.quota_alerts` (unik per pabrik, periode, dan ambang). Peringatan tampil di dashboard dan di Flutter owner. WhatsApp opsional lewat `whatsapp_messages`.
   - Batas lunak: nota tetap diterima setelah 100%, dan kelebihannya dicatat di `sobatnira.overage_records` per periode.
   - Satu-satunya batas keras: saat kuota laporan AI habis, agen owner membalas bahwa kuota bulan ini sudah terpakai dan tidak membuat laporan baru.
5. **Tagihan manual.** `sobatnira.invoices`: `number`, `factory_id`, `period`, `amount`, `status` (`DRAFT`, `ISSUED`, `PAID`, `VOID`), `paid_at`, dan catatan. Tidak ada payment gateway.
6. **Pengaturan.** Layar ubah `platform_settings` dan `cost_rates`.

### Endpoint

- `POST /platform/tenants`, `POST /platform/tenants/:id/factories`
- `POST /platform/tenants/:id/suspend`, `POST /platform/tenants/:id/activate` (begitu juga untuk pabrik)
- `POST /platform/invitations`, `POST /platform/memberships/:id/deactivate`, `POST /platform/memberships/:id/activate`
- `GET/POST/PUT /platform/plans`, `POST /platform/factories/:id/subscriptions`
- `GET /platform/quota?month`
- `GET/POST/PUT /platform/invoices`

Semua aksi tulis menerima `reason` (wajib untuk suspend dan nonaktifkan), diaudit, dan memakai header `Idempotency-Key` untuk mencegah klik ganda.

### Flutter

- Banner kuota 80% dan 100% di layar owner. Endpoint baca untuk owner: `GET /factories/:id/quota`.

### Kriteria terima

- Tenant baru sampai owner menerima undangan dan login di Flutter, tanpa SQL manual.
- Undangan gagal tidak meninggalkan membership.
- Pabrik yang di-suspend tidak bisa lagi mengirim intake baru lewat WhatsApp, review, maupun ekspor. Data lama tetap ada.
- Nota ke-(kuota+1) tetap diterima dan tercatat sebagai overage.
- Laporan AI ditolak dengan pesan yang jelas setelah kuotanya habis.

## Fase 4. Izin akses support (selesai)

Hasil: support bisa membantu mitra dengan izin owner, dan owner bisa melihat jejaknya.

Catatan penyelesaian (13 Desember 2026): migrasi 054 diuji di PostgreSQL loopback, lalu diterapkan ke database Supabase bersama (ledger `sobatnira._migrations` dengan checksum file). API, admin, dan APK belum dirilis. Penyimpangan dari rancangan di bawah:

- Data mitra dibaca sebagai owner pemberi izin, memakai kode baca yang sama dengan aplikasi owner dan isolasi pabrik (037), sehingga tidak ada query baca baru.
- Foto dialirkan lewat API dengan `no-store`, bukan lewat URL bertanda tangan.
- Satu pabrik hanya punya satu izin aktif. Memberi izin baru mengakhiri izin sebelumnya.
- Kedaluwarsa permintaan dihitung saat dibaca, tanpa job.
- Aksi owner tercatat di baris izin dan permintaan, bukan di `platform_audit_events`, karena tabel itu mewajibkan pelaku superadmin.
- Teks persetujuan masih sementara.

Rencana rinci: [superadmin-phase4-support-access](2026-12-13-superadmin-phase4-support-access.md).

### Model data

- `sobatnira.support_access_grants`: `id`, `tenant_id`, `factory_id`, `granted_by` (owner), `request_id` (opsional), `duration` (`24h` atau `7d`), `starts_at`, `expires_at`, `revoked_at`, `revoked_by`. Izin dianggap aktif bila belum lewat `expires_at` dan belum dicabut.
- `sobatnira.support_access_requests`: `id`, `factory_id`, `requested_by` (superadmin), `reason`, `status` (`PENDING`, `APPROVED`, `REJECTED`, `EXPIRED`), `decided_at`, `decided_by`. Permintaan kedaluwarsa setelah 72 jam.
- Setiap pembukaan data mitra mencatat `platform_audit_events` dengan `action='support.view'` dan metadata sumber datanya.

### Alur

1. Owner memberi izin sendiri dari Flutter, atau superadmin mengirim permintaan berisi alasan lalu owner menyetujui atau menolak.
2. Hanya owner pabrik itu yang bisa memberi, menyetujui, dan mencabut izin. Admin pabrik tidak bisa.
3. Selama izin aktif, superadmin bisa membuka isi nota dan revisinya, foto nota asli (URL bertanda tangan berumur pendek), laporan produksi, dan margin, semuanya read-only. Kredensial dan token tidak pernah ditampilkan.
4. Saat izin berakhir atau dicabut, akses tertutup pada request berikutnya. Tidak ada cache di browser yang bertahan setelah itu.

### Endpoint

- Owner (policy `factory`, role `owner`): `GET/POST /factories/:id/support-access`, `POST /factories/:id/support-access/:grantId/revoke`, `POST /factories/:id/support-requests/:id/approve|reject`, `GET /factories/:id/support-access/history`.
- Superadmin: `POST /platform/factories/:id/support-requests`, dan `GET /platform/support/:factoryId/...` untuk nota, foto, laporan, serta margin. Endpoint support selalu memeriksa izin aktif di database pada setiap request.

### Flutter

- Layar owner: beri izin (24 jam atau 7 hari), daftar permintaan masuk, cabut, dan riwayat akses (siapa, kapan, data apa).

### Kriteria terima

- Tanpa izin aktif, setiap endpoint support mengembalikan 403 dan tidak membocorkan keberadaan data.
- Admin pabrik tidak bisa memberi izin.
- Izin yang dicabut menutup akses pada request berikutnya.
- Semua pembukaan data muncul di riwayat owner.
- Tidak ada endpoint support yang bisa mengubah data mitra.

## Fase 5. Overview BI (selesai)

Hasil: ringkasan bisnis dalam satu layar sebagai halaman depan.

Catatan penyelesaian (13 Desember 2026): migrasi 055 dan kode API serta admin selesai dan lulus tes, lalu migrasi 055 diterapkan ke database Supabase bersama (ledger `sobatnira._migrations` dengan checksum file). API dan admin belum dirilis. Dokumentasi: bagian "Overview BI (Fase 5)" di `docs/admin-dashboard.md`. Penyimpangan dan batasan:

- Periode overview satu bulan kalender Jakarta. Adopsi dan kualitas AI memakai rentang hari bulan itu, sedangkan pabrik aktif mingguan selalu 7 hari terakhir dari sekarang.
- Pabrik berbayar adalah pabrik dengan langganan berjalan bukan `TRIAL`, dengan pabrik dan tenant aktif. Tanggal acuan bulan berjalan adalah hari ini.
- Baris `TRIAL` yang ditutup oleh pergantian paket menjadi `ENDED` terhitung berbayar untuk jendela lamanya.
- Hanya status aktif saat ini yang disimpan, sehingga suspend menghapus pabrik atau tenant dari MRR dan churn bulan-bulan lalu.
- Harga paket dihitung dari `plans.monthly_price` saat ini dan `platform_save_plan` mengubah harga di tempat, sehingga mengedit harga menulis ulang MRR bulan-bulan lalu dan NRR hanya mencerminkan pergantian paket, bukan perubahan harga.

### Cakupan

- Indikator utama: pabrik aktif mingguan, nota disahkan, persentase tanpa koreksi, biaya per nota, dan status kuota.
- Indikator bisnis dari `factory_subscriptions` dan `invoices`: MRR, logo churn, NRR, dan margin kotor per tenant (pendapatan paket dikurangi biaya variabel Fase 2). Ditampilkan dengan catatan bahwa angkanya belum bermakna selama tenant masih sedikit.
- Setiap kartu menautkan ke layar detail yang menjelaskan angkanya.

### Endpoint

- `GET /platform/overview?month`
- `GET /platform/metrics/revenue?from&to`

### Kriteria terima

- Setiap angka di overview sama dengan angka di layar detailnya untuk periode yang sama.
- Definisi MRR, churn, dan NRR tertulis di dokumentasi dan di tooltip layar.

## Fase 6. Notifikasi WhatsApp (selesai)

Hasil: owner menerima kabar WhatsApp untuk kuota dan akses support.

Catatan penyelesaian (13 Desember 2026): migrasi 056 dan kode API serta Flutter selesai dan lulus tes. Migrasi 056 sudah diterapkan ke database Supabase bersama (ledger `sobatnira._migrations` dengan checksum file). API dan APK belum dirilis. Dokumentasi: bagian "Notifikasi WhatsApp (Fase 6)" di `docs/admin-dashboard.md`. Rencana rinci: [superadmin-phase6-whatsapp-notify](2026-12-13-superadmin-phase6-whatsapp-notify.md).

### Cakupan

- Jenis kabar `QUOTA` (80% dan 100%) dan `SUPPORT` (permintaan izin, izin mulai dipakai, izin berakhir atau dicabut), hanya untuk owner.
- Kejadian dibaca dari `sobatnira.whatsapp_platform_news` (migrasi 056) oleh jadwal WhatsApp yang sudah ada, dengan jendela baca 1 hari.
- Owner bisa membisukan kedua jenis di Pengaturan › WhatsApp.

### Kriteria terima

- Satu kejadian sampai satu kali ke owner, meski jadwal berjalan berulang.
- Kabar menghormati bisukan dan jam tenang.
- Admin pabrik tidak menerima kabar kuota atau akses support.

## Ketergantungan antarfase

- Fase 1 hanya butuh Fase 0.
- Fase 2 butuh Fase 0. Layar biaya memakai navigasi Fase 1.
- Fase 3 butuh Fase 2 untuk kuota, overage, dan tagihan. Bagian tenant, pabrik, dan undangan bisa mulai paralel setelah Fase 1.
- Fase 4 hanya butuh Fase 0, dan bisa dikerjakan paralel dengan Fase 2–3 bila ada orang Flutter.
- Fase 5 butuh Fase 2 dan 3.
- Fase 6 butuh Fase 3 dan 4.

## Risiko

- **Suspend tidak dihormati di semua jalur.** Jalur WhatsApp, worker OCR, dan review punya cek akses sendiri. Mitigasi: uji per jalur di Fase 3.
- **Pencatatan pemakaian ganda atau hilang.** Mitigasi: kunci idempotensi, rekap ulang `usage_monthly`, dan rekonsiliasi terhadap `document_approvals`.
- **Kebocoran data mitra lewat metrik agregat.** Pabrik dengan sedikit nota bisa membuat agregat terlalu spesifik. Mitigasi: Fase 1 tidak menampilkan angka produksi atau keuangan per pabrik.
- **Kunci `service_role` bocor.** Mitigasi: hanya di environment NestJS, tidak pernah di build admin, dan diperiksa CI (cari string `service_role` di `apps/admin/dist`).
- **Satu orang superadmin kehilangan TOTP.** Mitigasi: minimal dua akun superadmin dan prosedur reset faktor lewat Supabase dashboard yang tercatat.

## Keputusan terbuka

| Butir | Dibutuhkan sebelum | Pemilik |
| --- | --- | --- |
| Pemilik area `apps/admin` | Fase 1 | Tim |
| Hosting statis (usulan: Cloudflare Pages dengan SPA fallback) | Rilis Fase 1 | Tim |
| Tarif provider OCR, Gemini, WhatsApp, dan storage | Fase 2 (layar biaya) | Tim bisnis |
| Harga paket, kuota Reguler/Intensif, tarif overage | Fase 3 (paket) | Register keputusan Pilot/SaaS |
| Format nomor tagihan dan pajak | Fase 3 (tagihan) | Tim bisnis |
| Teks persetujuan izin akses untuk owner | Fase 4 | Tim dan legal |
| Status baris ledger `045_production_read_cache.sql` | Cutover produksi | Tim backend |

## Dokumen pendukung

Tambahkan tautan di bawah saat dokumen tersedia. Dokumen pendukung yang menetapkan angka atau aturan mengalahkan contoh di dokumen ini.

| Dokumen | Untuk fase | Tautan |
| --- | --- | --- |
| Keputusan harga dan kuota | 3, 5 | _belum ada_ |
| Tarif biaya provider | 2 | _belum ada_ |
| Desain UI dashboard | 1–5 | _belum ada_ |
| Kebijakan akses data mitra | 4 | _belum ada_ |
| Prosedur operasional superadmin | 0 | [admin-dashboard.md](../../admin-dashboard.md) |
