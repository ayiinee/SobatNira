# Dashboard superadmin

`apps/admin` adalah aplikasi web (React + Vite) untuk superadmin platform. Fase 0 mencakup login, pendaftaran atau verifikasi TOTP, dan `GET /platform/me`. Fase 1 menambahkan halaman pemantauan (lihat di bawah). Desain lengkap ada di [spesifikasi dashboard superadmin](superpowers/specs/2026-12-10-superadmin-dashboard-design.md).

## Menambah superadmin

Akun harus sudah ada di `auth.users`. Jalankan SQL ini sebagai pemilik database, bukan lewat aplikasi.

```sql
INSERT INTO sobatnira.platform_admins(user_id) VALUES ('<uuid dari auth.users>');
```

- Akun superadmin tidak boleh menjadi anggota aktif pabrik. API menolak akun yang memenuhi keduanya.
- Sesi wajib `aal2`: pengguna harus mendaftarkan TOTP pada login pertama, lalu memverifikasinya di setiap sesi. Tanpa MFA, kebijakan `platform` menolak permintaan.
- Untuk mencabut akses, set `is_active = false` pada barisnya.

## Konfigurasi build

Atur variabel berikut saat build (contoh di `apps/admin/.env.example`). Dua variabel terakhir opsional.

| Variabel | Isi |
| --- | --- |
| `VITE_API_BASE_URL` | URL dasar API NestJS |
| `VITE_SUPABASE_URL` | URL proyek Supabase |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Kunci publishable Supabase |
| `VITE_RAILWAY_URL` | Tautan `Railway` di halaman Status sistem (kosong = tidak tampil) |
| `VITE_SENTRY_URL` | Tautan `Sentry` di halaman Status sistem (kosong = tidak tampil) |

Jangan pernah mengisi secret atau kunci `service_role` di build admin. Semua variabel `VITE_*` masuk ke bundel yang dikirim ke browser.

## Halaman Fase 1

Semua halaman hanya-baca (`GET /platform/...`), dijaga `@PlatformOnly(<modul>)`.

| Halaman | Modul | Isi |
| --- | --- | --- |
| Tenant & pabrik | `tenants`, `users` | Daftar tenant, detail pabrik, anggota dan operator (nomor ditampilkan `+62•••1234`). |
| Adopsi | `adoption` | Funnel foto, draf, revisi admin, nota disahkan; median waktu sah; ekspor laporan; pabrik tidak aktif. |
| Kualitas AI | `ai-quality` | Akurasi ekstraksi, kegagalan OCR, latensi, fallback Gemini, foto per nota, field paling sering dikoreksi. |
| Status sistem | `system` | Koneksi layanan, antrean OCR/WhatsApp/laporan, kegagalan terakhir. Dimuat ulang tiap 60 detik; API menyimpan hasil 30 detik. |
| Log audit | `audit` | Aksi superadmin dengan filter rentang dan tenant, paginasi `Muat lagi`. |

Respons tidak pernah memuat `extraction`, `envelope`, isi nota, nomor telepon utuh, angka produksi, atau margin.

## Tampilan dan mode pratinjau

Tampilan memakai bingkai hijau dengan "lembar" konten melayang, sidebar dengan pill aktif, topbar berisi breadcrumb dan pencarian (`Ctrl+K`), serta toast dan dialog bertahap untuk aksi. Lebar minimum 1024 px, tanpa mode gelap dan tanpa tata letak HP.

### Menjalankan pratinjau

`cd apps/admin && npm run dev:preview` menyajikan aplikasi dengan data sintetis tanpa login dan tanpa Supabase. Mode ini hanya aktif di dev (`import.meta.env.DEV` dan `VITE_ADMIN_PREVIEW=1`). Build produksi tidak membawa data pratinjau. Setelah `npm run build`, jalankan `npm run check:bundle`; skrip ini gagal bila bundel produksi memuat `PREVIEWSECRET`, `preview-api`, `example.com`, atau `installPreview` (CI menjalankannya). `vite build --mode preview` bukan build yang didukung.

- `?screen=login`, `?screen=enroll`, atau `?screen=verify` menampilkan layar autentikasi.
- `?fail=1` membuat semua permintaan `GET` ke `/platform/*` dijawab 500, kecuali `/platform/me`, untuk memeriksa tampilan error dan tombol `Coba lagi`.
- Aksi tulis (buat tenant, suspend, tagihan, dan sebagainya) mengubah data di memori. Muat ulang halaman untuk mengembalikannya.

Data pratinjau ada di `src/preview/fixtures.ts` dan hanya berisi data sintetis. Angka Overview mengikuti bulan terakhir di Pendapatan, jadi ubah keduanya bersama.

### Letak token dan aturan komponen

- Token (warna, radius, ukuran teks) ada di `src/ui/tokens.css` sebagai CSS variable. Pakai variabel itu, bukan warna tetap.
- Komponen dasar ada di `src/ui/` (Button, Card, Stat, Field, Badge, Toast, dan lainnya), masing-masing dengan CSS di sebelah file-nya. Tabel memakai `src/components/DataTable.tsx`. Aksi tulis memakai `ActionDialog`.
- Teks Bahasa Indonesia, sentence case, tanpa huruf besar semua dan tanpa emoji. Pesan error API lewat `apiErrorMessage`.
- Kartu memakai border 1 px; bayangan hanya untuk dialog, toast, dan palette.
- Satu `Idempotency-Key` per pembukaan dialog, dipakai ulang saat kirim ulang. Dialog tetap terbuka bila gagal.
- Fokus keyboard harus terlihat dan animasi menghormati `prefers-reduced-motion`.
- Tabel yang lebih lebar dari lembar bergulir ke samping di dalam kartunya. Halaman tidak boleh punya scroll horizontal.

## Arti metrik

- Kolom **Kesehatan pabrik** di daftar tenant dan badge di detail pabrik dihitung oleh `platform_tenants` dan `platform_tenant` (migrasi 057). `Aktif digunakan` berarti pabrik punya nota sah dalam `inactive_factory_days`. `N pabrik tidak aktif` menghitung pabrik yang tidak disuspend tanpa nota sah dalam rentang itu. `Akses sinkron` berarti role dan status setiap anggota di `factory_memberships` sama dengan `review_memberships`. `N akses tidak sinkron` menghitung anggota yang tidak sama, dengan aturan yang sama seperti kolom Catatan di detail tenant.

- Nota disahkan = baris `public.document_approvals`. "Pertama kali disahkan" = `MIN(approved_at)` per `document_id`. Pabrik nota = `public.source_documents.factory_id`. Data `intake_documents` tidak dipakai.
- Ekspor laporan lewat agen owner = `sobatnira.report_exports` dengan `delivery_target IS NOT NULL`.
- Latensi OCR = `(envelope->'processing'->>'duration_ms')::int`. Fallback Gemini = `(envelope->'processing'->>'reread_attempts')::int > 0`. Keduanya dari `public.extraction_attempts` dengan `envelope IS NOT NULL`. Percobaan gagal = `error_code IS NOT NULL`.
- `% tanpa koreksi` = nota disahkan tanpa koreksi admin maupun operator dibagi nota disahkan. `Gagal OCR` = percobaan gagal dibagi seluruh percobaan.
- Rentang tanggal: `from`/`to` berformat `YYYY-MM-DD`, batas hari Asia/Jakarta, `to` inklusif. Default 30 hari terakhir. Maksimal 180 hari; selain itu API menjawab 400 `Rentang tanggal tidak valid.`
- Paginasi: `limit` default 50, maksimal 100; `cursor` opak; respons `{ items, nextCursor }`, `nextCursor` null di halaman terakhir.
- Angka tanpa data ditampilkan `—`.

## Ambang

Disimpan di `sobatnira.platform_settings`. Sampai layar ubah tersedia di Fase 3, ubah lewat SQL sebagai pemilik database.

| Kunci | Default | Arti |
| --- | --- | --- |
| `inactive_factory_days` | 3 | Pabrik tanpa nota sah selama sekian hari ditandai tidak aktif. |
| `photos_per_note_alarm` | 4 | Rata-rata foto per nota di atas angka ini memicu peringatan. |
| `stuck_job_minutes` | 15 | Job di antrean lebih lama dari ini dihitung macet. |

```sql
UPDATE sobatnira.platform_settings SET value = '5'::jsonb, updated_at = now() WHERE key = 'photos_per_note_alarm';
```

## Deploy Fase 1

Urutan wajib:

1. `npm run db:migrate` di `apps/api` (migrasi bisnis termasuk 048 dan 049).
2. Bila memakai role runtime terpisah, jalankan ulang `apps/api/scripts/database-runtime-grants.sql`.
3. Deploy API.
4. Build dan deploy admin.

Catatan indeks: migrasi 048 membuat indeks `document_approvals(document_id, approved_at)` hanya bila tabel OCR sudah ada. Di lingkungan baru yang menjalankan migrasi bisnis sebelum runner OCR, buat manual setelah runner OCR selesai:

```sql
CREATE INDEX IF NOT EXISTS document_approvals_document_approved_idx
  ON public.document_approvals(document_id, approved_at);
```

## Deploy

Build dengan `npm run build` dari `apps/admin`, lalu sajikan folder `dist/` sebagai situs statis. Atur SPA fallback agar semua rute yang tidak cocok dengan file mengembalikan `index.html`.

Tambahkan domain admin ke `CORS_ORIGINS` di API. CORS bukan batas keamanan; yang melindungi data adalah kebijakan `platform` (token Supabase, `aal2`, baris aktif di `platform_admins`, bukan anggota pabrik).

## Batasan saat ini

Celah Fase 1: kesehatan worker dan bridge WhatsApp hanya terlihat lewat angka antrean (queued/stuck/lastSentAt), belum ada heartbeat tersendiri.

Pembatas laju 120 permintaan per 60 detik per superadmin disimpan di memori, jadi berlaku per instance API. Pindahkan ke penyimpanan bersama jika API berjalan lebih dari satu instance.

## Tes

- `cd apps/admin && npm test && npm run build`
- `cd apps/api && npm run test:platform-db` (memakai `DATABASE_URL` dari env atau `.env` root. Arahkan ke PostgreSQL loopback lokal yang sudah dimigrasi, bukan database bersama. Tes menolak host selain `127.0.0.1`, `localhost`, atau `[::1]`)

## Metering dan biaya (Fase 2)

Event pemakaian (`sobatnira.usage_events`) diturunkan dari tabel sumber oleh job penyapuan, bukan disisipkan di jalur intake. Mengulang job, webhook, atau pengesahan yang sama tidak menggandakan event karena kunci idempotensi diambil dari id baris sumber.

| Kind | Kunci idempotensi | Quantity | Waktu kejadian | Sumber |
|---|---|---|---|---|
| `NOTE_APPROVED` | `note:<document_id>` | 1 | `MIN(approved_at)` per dokumen | `public.document_approvals` join `public.source_documents` |
| `AI_REPORT` | `report:<export_id>` | 1 | `created_at` | `sobatnira.report_exports` dengan `delivery_target IS NOT NULL` |
| `PHOTO` | `photo:<submission_id>` | 1 | `created_at` | `public.document_submissions` |
| `OCR_PAGE` | `ocr:<attempt_id>` | 1 | `completed_at` | `public.extraction_attempts` dengan `envelope IS NOT NULL` |
| `GEMINI_CALL` | `gemini:<attempt_id>` | nilai terbesar dari `processing.reread_attempts` dan `processing.token_usage.responses_measured` (hanya bila > 0) | `completed_at` | sama dengan `OCR_PAGE` |
| `GEMINI_TOKENS` | `tokens:<attempt_id>` | `processing.token_usage.total_tokens` (hanya bila > 0) | `completed_at` | sama dengan `OCR_PAGE` |
| `WHATSAPP_MESSAGE` | `wa:<message_id>` | 1 | `sent_at` | `sobatnira.whatsapp_messages` dengan `status='SENT'` |
| `WHATSAPP_MESSAGE` | `notice:<notice_id>:<provider_message_id>` | 1 | `available_at` | `public.whatsapp_notices` dengan `status='SENT'` |
| `STORAGE_GB_DAY` | `storage:<factory_id>:<YYYY-MM-DD Jakarta>` | `SUM(size_bytes)/1e9` | `now()` | `public.media_assets` per pabrik, satu per hari |

Angka di envelope hanya dibaca bila bertipe number JSON. Envelope yang rusak hanya menghasilkan `OCR_PAGE` dan tidak menghentikan penyapuan. Section vision melaporkan `reread_attempts=1` padahal memanggil Gemini sekali per potongan, karena itu `GEMINI_CALL` juga memakai `responses_measured`. Notifikasi yang dikirim ulang memakai id baris yang sama, jadi kuncinya menyertakan `provider_message_id` agar setiap kiriman terhitung.

Kuota: `NOTE_APPROVED` dan `AI_REPORT`. Biaya: `PHOTO`, `OCR_PAGE`, `GEMINI_CALL`, `GEMINI_TOKENS`, `WHATSAPP_MESSAGE`, `STORAGE_GB_DAY`.

Biaya event = `quantity x unit_cost` dari tarif dengan `effective_from` terbesar yang tidak melewati tanggal kejadian (zona Jakarta). Tarif tidak pernah ditimpa: menyimpan ulang `(kind, effective_from)` yang sama ditolak 409, dan koreksi dilakukan dengan baris bertanggal baru. Ubah tarif dicatat di audit (`COST_RATE_SET`).

### Mengaktifkan penyapuan

Set `USAGE_CAPTURE_ENABLED=true` di environment API. Putaran pertama melakukan backfill penuh dari data historis (kecuali storage). Putaran berikutnya menyapu sejak 2 hari sebelum `created_at` event terakhir, jadi job yang mati lebih lama tidak kehilangan event.

Halaman Pemakaian menampilkan "Penyapuan pemakaian belum berjalan." hanya untuk bulan berjalan, bila rollup terakhir (`max(refreshed_at)` di `sobatnira.usage_monthly`, semua pabrik) kosong atau lebih tua dari 30 menit.

### Urutan deploy Fase 2

1. Migrasi 050 dan 051 (`npm run db:migrate` di `apps/api`).
2. Jalankan ulang `apps/api/scripts/database-runtime-grants.sql` bila memakai role runtime terpisah.
3. Deploy API dengan `USAGE_CAPTURE_ENABLED=true`.
4. Build dan deploy admin.

### Keterbatasan Fase 2

- Event muncul paling lambat sekitar 10 menit setelah kejadian.
- Storage hanya mencakup foto (`media_assets`): satu snapshot per hari kalender Jakarta, tanpa histori. Ukuran PDF laporan tidak dihitung.
- Notifikasi `whatsapp_notices` tidak punya `created_at`, jadi waktu kejadiannya memakai `available_at`.
- Tarif kosong sampai keputusan tarif provider. Kind tanpa tarif ditampilkan sebagai "Tarif belum diisi" dan tidak dihitung ke total biaya.

## Kelola tenant dan anggota (Fase 3A)

Halaman Tenant memuat tombol tulis untuk modul `tenants` (tenant, pabrik, suspend) dan `users` (undangan, membership). Tombol disembunyikan bila modul tidak ada di `me.modules`. Setiap aksi tulis mengirim header `Idempotency-Key`: satu kunci per dialog yang dibuka, dipakai ulang saat mengulang setelah gagal.

### Alur onboarding

1. Buat tenant ("Tenant baru").
2. Tambah pabrik di halaman detail tenant.
3. Undang owner pabrik (email, peran `owner`).
4. Owner menerima email undangan, lalu login di aplikasi Flutter.

Hasil undangan: "Undangan terkirim." untuk akun baru, atau "Akun sudah ada; akses ditambahkan." untuk akun Auth yang sudah ada. Permintaan ulang dengan kunci yang sama selalu dilaporkan sebagai "Akun sudah ada; akses ditambahkan." karena status kirim email tidak disimpan.

### Konfigurasi undangan (API)

- `PLATFORM_INVITES_ENABLED=true` mengizinkan pembuatan akun Auth baru lewat undangan. Tanpa ini, hanya akun Auth yang sudah ada yang bisa ditambahkan (503 untuk email baru).
- `SUPABASE_ADMIN_INVITE_REDIRECT_URL` adalah URL tujuan tautan di email undangan.

### Arti suspend

Suspend hanya mengubah `is_active` pada tenant atau pabrik. Jalur yang berhenti: intake WhatsApp, review, route pabrik, agen owner, pengiriman laporan, tautan WhatsApp, dan klaim job OCR. Data tetap: membership, sesi agen, tautan WhatsApp, nota, dan laporan tidak dihapus atau dicabut, jadi "Aktifkan" memulihkan semuanya. Alasan wajib untuk suspend tenant/pabrik dan nonaktifkan anggota. Operator tidak dikelola di sini.

### Urutan rilis Fase 3A

1. Migrasi 052 (`npm run db:migrate` di `apps/api`).
2. Jalankan ulang `apps/api/scripts/database-runtime-grants.sql` bila memakai role runtime terpisah.
3. Deploy API (atur variabel undangan di atas).
4. Build dan deploy admin.

## Paket, kuota, dan tagihan (Fase 3B)

Halaman Bisnis › Paket, Kuota, Tagihan memakai modul `plans`. Halaman Operasional › Pengaturan memakai modul `system`. Detail tenant menampilkan "Paket: <nama> (<status>)" per pabrik dengan aksi "Atur paket". Semua aksi tulis mengirim `Idempotency-Key` seperti Fase 3A.

### Arti langganan berjalan dan kuota

- Langganan berjalan adalah langganan yang tanggalnya mencakup hari ini (untuk bulan lampau: hari terakhir bulan itu), termasuk langganan yang sudah diakhiri oleh pergantian paket; bila tumpang tindih, pengaturan terbaru yang berlaku. Satu pabrik punya paling banyak satu langganan terbuka; mengatur paket baru mengakhiri langganan lama sehari sebelum langganan baru mulai.
- Pabrik tanpa langganan berjalan tidak punya batas: tanpa peringatan, overage, atau penolakan laporan.
- Kuota nota dihitung dari `usage_monthly` (tertinggal paling lama sekitar 10 menit). Kuota laporan AI dihitung langsung dari `report_exports` yang diminta lewat agen owner (`delivery_target` terisi); ekspor dari Flutter dan jalur WhatsApp roles tidak dihitung dan tidak dibatasi.
- Ambang peringatan pertama ada di setting `quota_warning_percent` (default 80, rentang 50–99). Ambang kedua tetap 100. Level "Hampir habis" mulai di ambang pertama, "Terlampaui" mulai di 100%.
- Overage adalah nota di atas kuota. Jumlah awal tagihan = harga bulanan + overage × harga nota lebih, dan dapat diubah sebelum tagihan terbit.
- Batas keras hanya berlaku untuk laporan AI agen owner; bila kuota habis, agen menolak laporan baru. Intake nota tidak pernah diblokir oleh kuota, paket, atau tagihan.
- Paket tidak diisi otomatis. Harga dan kuota masih keputusan terbuka, jadi tabel paket kosong sampai superadmin membuatnya.

### Tagihan manual

Tagihan dicatat manual, tanpa payment gateway. Alur status: `DRAFT` → `ISSUED` → `PAID`, atau `VOID` dari `DRAFT`/`ISSUED`. Jumlah hanya bisa diubah saat `DRAFT`. Tanggal bayar hanya dikirim saat menandai lunas. Nomor tagihan berbentuk `SN-<YYYYMM>-<5 digit>`.

### Urutan rilis Fase 3B

1. Migrasi 053 (`npm run db:migrate` di `apps/api`).
2. Jalankan ulang `apps/api/scripts/database-runtime-grants.sql` bila memakai role runtime terpisah.
3. Deploy API.
4. Build dan deploy admin.
5. Rilis APK Flutter (endpoint kuota owner).

## Izin akses support (Fase 4)

Detail tenant menampilkan tautan "Akses support" per pabrik (modul `support-access`). Halaman itu menampilkan izin yang sedang aktif, permintaan terakhir, dan tombol "Minta akses ke owner" dengan alasan wajib. Selama izin aktif, superadmin bisa membaca nota (isi, revisi, dan foto), laporan produksi, dan margin pabrik itu. Akses ini hanya baca.

Owner mengatur izin dari aplikasi: Pengaturan › Akses support. Owner bisa memberi izin 24 jam atau 7 hari, menyetujui atau menolak permintaan, mencabut izin, dan melihat riwayat akses. Admin pabrik tidak bisa mengatur izin.

### Aturan

- Izin dianggap aktif bila belum lewat `expires_at` dan belum dicabut. Setiap pabrik hanya punya satu izin aktif. Memberi izin baru mengakhiri izin sebelumnya.
- Permintaan superadmin kedaluwarsa 72 jam setelah dibuat. Satu pabrik hanya boleh punya satu permintaan yang masih menunggu.
- Setiap pembacaan diperiksa ulang di database lewat `sobatnira.support_open` dan dicatat sebagai `support.view` di `platform_audit_events`. Metadatanya `{source, ref, grantId}`, dengan `source` bernilai `notes`, `note`, `photo`, `production-report`, atau `profit-report`. Owner melihat catatan ini di riwayatnya.
- Bila izin tidak ada, sudah habis, sudah dicabut, atau pabriknya tidak dikenal, API menjawab 403 `Izin akses support tidak aktif.` Nota atau foto dari pabrik lain menghasilkan 404.
- Data dibaca sebagai owner yang memberi izin, memakai kode baca yang sama dengan aplikasi owner dan isolasi pabrik bertanda tangan (migrasi 037). Bila owner itu dinonaktifkan, atau pabrik maupun tenantnya di-suspend, izinnya tidak berlaku lagi.
- Foto dialirkan lewat API dengan `Cache-Control: private, no-store`, bukan lewat URL bertanda tangan. Halaman admin tidak menyimpan data mitra di cache dan melepas URL objek foto saat halaman ditutup.
- Teks persetujuan di aplikasi masih sementara, menunggu keputusan tim dan legal: "Tim SobatNira dapat melihat nota, foto nota, laporan produksi, dan margin pabrik ini tanpa bisa mengubahnya. Setiap akses tercatat di riwayat."

### Endpoint

- Owner (`@FactoryRoles('owner')`), di bawah `/tenants/:tenantId/factories/:factoryId`:
  - `GET support-access`
  - `GET support-access/history`
  - `POST support-access` `{duration: '24h'|'7d'}`
  - `POST support-access/:grantId/revoke`
  - `POST support-requests/:requestId/approve` `{duration}`
  - `POST support-requests/:requestId/reject`
- Superadmin:
  - `GET /platform/factories/:id/support`
  - `POST /platform/factories/:id/support-requests` `{reason}`, dengan `Idempotency-Key`
  - `GET /platform/support/:factoryId/notes?status&page`
  - `GET /platform/support/:factoryId/notes/:taskId`
  - `GET /platform/support/:factoryId/notes/:taskId/assets/:assetId`
  - `GET /platform/support/:factoryId/production-report`
  - `GET /platform/support/:factoryId/profit-report`

### Urutan rilis Fase 4

1. Migrasi 054 (`npm run db:migrate` di `apps/api`).
2. Jalankan ulang `apps/api/scripts/database-runtime-grants.sql` bila memakai role runtime terpisah.
3. Deploy API.
4. Build dan deploy admin.
5. Rilis APK Flutter (Pengaturan › Akses support).

## Overview BI (Fase 5)

Halaman depan admin adalah Overview (hash kosong atau tidak dikenal membuka `#/overview`). Pendapatan ada di `#/revenue`. Keduanya memakai modul `overview` dan hanya membaca, tanpa audit.

### Endpoint

- `GET /platform/overview?month=YYYY-MM` (default bulan ini, zona Asia/Jakarta). Bulan diubah menjadi rentang hari pertama sampai hari terakhir bulan untuk adopsi dan kualitas AI.
- `GET /platform/metrics/revenue?from=YYYY-MM&to=YYYY-MM`. Default `to` bulan ini dan `from` 11 bulan sebelumnya. Rentang terbalik atau lebih dari 24 bulan dijawab 400 `Rentang bulan tidak valid.`

### Sumber tiap kartu

Setiap angka diambil dari layar detailnya dan kartunya menautkan ke sana dengan periode yang sama.

- Pabrik aktif mingguan: Adopsi (`weeklyActiveFactories`, selalu 7 hari terakhir dari sekarang).
- Nota disahkan dan persen tanpa koreksi: Kualitas AI (`approved`, `approvedWithoutCorrection / approved`, kosong bila belum ada nota).
- Biaya per nota, biaya variabel, dan tarif yang belum diisi: Biaya.
- Status kuota: Kuota (jumlah pabrik berlevel `EXCEEDED`, `WARNING`, tanpa paket, dan total).
- MRR, tenant berbayar, logo churn, dan NRR: Pendapatan, baris bulan itu.

### Definisi

Kalimat berikut sama dengan `apps/admin/src/pages/revenue-definitions.ts` dan tampil sebagai tooltip di kedua layar.

- MRR: MRR adalah jumlah harga bulanan paket dari pabrik berbayar pada bulan itu. Pabrik berbayar punya langganan berjalan yang bukan TRIAL, dan pabrik serta tenantnya aktif.
- Logo churn: Logo churn adalah jumlah tenant berbayar bulan sebelumnya yang tidak berbayar lagi bulan ini, dibagi jumlah tenant berbayar bulan sebelumnya.
- NRR: NRR adalah MRR bulan ini dari tenant yang berbayar bulan sebelumnya, dibagi MRR bulan sebelumnya dari tenant yang sama. Tenant baru tidak dihitung.
- Margin kotor: Margin kotor adalah tagihan berstatus ISSUED atau PAID pada bulan itu dikurangi biaya variabel tenant pada bulan yang sama.
- Pabrik aktif mingguan: Pabrik aktif mingguan adalah pabrik dengan nota disahkan dalam 7 hari terakhir dari sekarang, tidak mengikuti bulan yang dipilih.

Tanggal acuan langganan adalah hari ini untuk bulan berjalan dan hari terakhir bulan untuk bulan lalu, memakai aturan jendela tanggal yang sama dengan kuota (053). Nilai tanpa pembagi ditampilkan `—`. Kedua layar memuat catatan "Angka pendapatan belum bermakna selama tenant masih sedikit."

### Batasan yang diketahui

- Langganan `TRIAL` yang kemudian ditutup oleh pergantian paket berstatus `ENDED`, sehingga terhitung berbayar untuk jendela lamanya.
- Hanya status aktif saat ini yang disimpan. Meng-suspend pabrik atau tenant menghapusnya dari MRR dan churn bulan-bulan lalu juga, bukan hanya sejak tanggal suspend.
- Harga paket dihitung dari `plans.monthly_price` saat ini dan `platform_save_plan` mengubah harga di tempat, sehingga mengedit harga menulis ulang MRR bulan-bulan lalu dan NRR hanya mencerminkan pergantian paket, bukan perubahan harga.

### Urutan rilis Fase 5

1. Migrasi 055 (`npm run db:migrate` di `apps/api`).
2. Jalankan ulang `apps/api/scripts/database-runtime-grants.sql` bila memakai role runtime terpisah.
3. Deploy API.
4. Build dan deploy admin.

## Notifikasi WhatsApp (Fase 6)

Owner pabrik menerima kabar WhatsApp untuk kuota dan akses support. Kabar ini memakai jalur kabar WhatsApp yang sudah ada, tanpa jalur kirim baru. Dua jenis kabarnya adalah `QUOTA` dan `SUPPORT`.

### Kejadian dan penerima

- Kuota: peringatan 80% dan 100% untuk kuota nota atau laporan AI (dari `quota_alerts`).
- Akses support: superadmin meminta izin, tim mulai membuka data, dan izin berakhir atau dicabut dengan jumlah kali data dibuka. Izin yang berakhir karena diganti izin baru tidak dikabarkan, dan izin yang diberikan owner sendiri tidak dikabarkan.
- Hanya owner yang menerima. Admin pabrik tidak menerima kabar ini.
- Alasan permintaan dari superadmin ikut dikirim (maksimal 200 karakter, sudah dibersihkan). Email superadmin tidak ikut.

### Aturan kirim

- Jadwal WhatsApp membaca kejadian lewat `sobatnira.whatsapp_platform_news` (migrasi 056) dan mencatatnya sebagai kabar. Satu kejadian hanya dikabarkan sekali.
- Pengiriman mengikuti aturan kabar yang ada: owner bisa membisukan tiap jenis di Pengaturan › WhatsApp, kabar ditahan saat jam tenang, kabar berdekatan dibundel, dan kabar di dekat akhir sif masuk rangkuman sif.
- Rangkuman sif tidak dibuat hanya karena ada kabar kuota atau support. Bila rangkuman tetap dibuat, kabarnya ikut tampil.

### Contoh teks

- Kuota di bawah 100%: `📊 Kuota nota bulan ini sudah 80%`
- Kuota habis: `🚫 Kuota nota bulan ini habis` (atau `laporan AI`)
- Permintaan izin: `🔐 Tim SobatNira meminta izin membuka data pabrik`
- Izin mulai dipakai: `👀 Tim SobatNira mulai membuka data pabrik`
- Izin berakhir: `🔒 Akses support berakhir` (atau `🔒 Akses support dicabut`)

### Syarat aktif

`WHATSAPP_ROLES_ENABLED=true` dan `DOCUMENT_WORKER_ENABLED=true`. Pabrik juga harus punya nomor owner yang tersambung.

### Batasan

- Jendela baca 1 hari. Kejadian yang lebih tua tidak dikabarkan, misalnya setelah server mati lebih dari sehari. Saat pertama dirilis, kejadian sehari terakhir ikut dikabarkan sekali.
- Kabar bisa tertunda oleh jendela bundel 10 menit dan pesan yang sedang dikirim. Kabar yang tiba saat jam tenang dialihkan ke rangkuman sif bila rangkuman itu dekat. Permintaan izin berlaku 72 jam, jadi tertunda masih aman.
- Owner yang menyambungkan nomor setelah suatu kejadian tidak menerima kabar lama itu. Kabar dicatat sekali, dan pengiriman hanya ke nomor yang sudah tersambung saat itu.
- Owner tanpa nomor tersambung tidak menerima kabar. Persetujuan izin tetap di aplikasi, bukan lewat balasan WhatsApp.

### Urutan rilis Fase 6

1. Migrasi 056 (`npm run db:migrate` di `apps/api`).
2. Jalankan ulang `apps/api/scripts/database-runtime-grants.sql` bila memakai role runtime terpisah.
3. Deploy API.
4. Rilis APK Flutter (label Kuota paket dan Akses support di Pengaturan › WhatsApp).
