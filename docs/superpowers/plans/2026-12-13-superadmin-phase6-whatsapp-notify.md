# Fase 6 Notifikasi WhatsApp kuota dan akses support Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Owner pabrik menerima kabar WhatsApp untuk tiga hal yang sekarang hanya tampil di dashboard atau aplikasi: peringatan kuota (80% dan 100%), permintaan izin akses dari tim SobatNira, serta awal dan akhir akses support beserta ringkasannya.

**Architecture:** Fase ini tidak membuat jalur kirim baru. Kabar baru masuk ke jalur kabar WhatsApp yang sudah ada: `recordNews` → `whatsapp_news`/`whatsapp_deliveries` → `planDelivery` (bisukan, jam tenang, bundel, rangkuman sif) → `Outbox`. Ada dua jenis kabar baru, `QUOTA` dan `SUPPORT`, yang hanya dikirim ke owner. `WhatsAppSchedule` sudah berjalan tiap menit per pabrik yang punya nomor tersambung. Jadwal itu mengambil kejadian baru dari satu fungsi definer, `sobatnira.whatsapp_platform_news(p_factory, p_since)` (migrasi 056), lalu mencatatnya sebagai kabar. Kunci dedupe membuat satu kejadian hanya dikabarkan sekali. Transaksi superadmin dan owner (054) tidak disentuh.

**Tech Stack:** PostgreSQL (fungsi definer), NestJS + `pg`, `node:test` (.cjs); Flutter.

**Spec:** [rencana induk](2026-12-10-superadmin-master-plan.md), bagian "Perubahan sejak spec" butir pertama (kabar kuota dan izin akses lewat `whatsapp_messages`, menghormati `muted` dan jam tenang), ditambah keputusan di bawah.

## Keputusan (berlaku untuk semua task)

1. **Jenis kabar baru:** `QUOTA` dan `SUPPORT`. Keduanya ditambahkan ke `NEWS_KINDS` dan `AUDIENCE` dengan `{ owner: true, admin: false }`. Owner bisa membisukan keduanya lewat `muted` yang sudah ada. Tidak ada jenis `MessageKind` baru: pesan tetap ber-`kind` `NEWS` atau `SUMMARY`.
2. **Sumber kejadian** adalah `sobatnira.whatsapp_platform_news(p_factory uuid, p_since timestamptz)`, yang mengembalikan `TABLE(kind text, dedupe_key text, data jsonb, occurred_at timestamptz)`:
   - `QUOTA`: baris `quota_alerts` pabrik itu dengan `created_at >= p_since`.
     - Kunci: `<period YYYY-MM-DD>:<kind>:<threshold>`.
     - `data`: `{"event":"QUOTA","quotaKind":"NOTE"|"AI_REPORT","threshold":int,"used":int,"quota":int,"period":"YYYY-MM-DD"}`.
     - `occurred_at` = `created_at`.
   - `SUPPORT` `REQUESTED`: `support_access_requests` dengan `created_at >= p_since`, `status='PENDING'`, dan `expires_at > now()`.
     - Kunci: `requested:<id>`.
     - `data`: `{"event":"REQUESTED","reason":text,"expiresAt":timestamptz}`.
     - `occurred_at` = `created_at`.
     - Email superadmin tidak ikut dikirim.
   - `SUPPORT` `OPENED`: event `support.view` pertama per `grantId` di `platform_audit_events` untuk pabrik itu, dengan `created_at >= p_since`. "Pertama" berarti tidak ada event `support.view` lebih awal dengan `grantId` yang sama.
     - Kunci: `opened:<grantId>`.
     - `data`: `{"event":"OPENED","expiresAt":<expires_at izin>}`.
   - `SUPPORT` `ENDED`: izin yang berakhir (`COALESCE(revoked_at, expires_at)`) dalam `[p_since, now()]`.
     - Izin yang dicabut karena diganti izin baru (ada izin lain untuk pabrik itu dengan `starts_at = revoked_at`) tidak dikabarkan.
     - Kunci: `ended:<grantId>`.
     - `data`: `{"event":"ENDED","revoked":bool,"views":int}`, dengan `views` = jumlah `support.view` ber-`grantId` itu.
     - `occurred_at` = waktu berakhir.
   - Izin yang diberikan owner sendiri tidak dikabarkan, karena owner sudah tahu.
3. **Jendela baca:** `p_since = now − 1 hari`. Kejadian yang lebih tua tidak dikabarkan (misalnya setelah server mati lebih dari sehari). Saat pertama dirilis, kejadian sehari terakhir ikut dikabarkan sekali. Dedupe memakai `UNIQUE (factory_id, kind, dedupe_key)` yang sudah ada.
4. **Pengiriman** mengikuti `planDelivery` apa adanya. Kabar dibisukan bila owner membisukan jenisnya. Kabar ditahan saat jam tenang. Kabar yang dekat akhir sif masuk rangkuman sif, dan kabar yang berdekatan dibundel. Akibatnya permintaan izin bisa tertunda oleh jendela bundel 10 menit dan pesan yang sedang dikirim, atau dialihkan ke rangkuman sif bila tiba saat jam tenang. Itu diterima, karena permintaan berlaku 72 jam.
5. **Rangkuman sif** tidak dibuat hanya karena ada kabar `QUOTA`/`SUPPORT`. Query kabar di `WhatsAppSchedule.summary` mengecualikan kedua jenis itu dari syarat "ada kabar". Bila rangkuman tetap dibuat, keduanya ikut muncul di "Kabar sejak pesan terakhir".
6. **Teks pesan** (`copy.ts`). Teks alasan dari superadmin dilewatkan `safe(reason, 200)`. Waktu memakai `dayOf` + `clock` (WIB). Baris di bawah adalah isi `body()`. Baris penutup menggantikan "Balas pesan ini untuk bertanya.", karena agen WhatsApp tidak menjawab soal kuota dan izin.
   - `QUOTA`, kata benda `nota` untuk `NOTE`, `laporan AI` untuk `AI_REPORT`:
     - Di bawah 100: `📊 Kuota <kata benda> bulan ini sudah <threshold>%`, `Terpakai <used> dari <quota>.`
     - Pada 100: `🚫 Kuota <kata benda> bulan ini habis`, `Terpakai <used> dari <quota>.`
     - Penutup `NOTE` 100: `Nota tetap diterima dan dihitung sebagai kelebihan pemakaian. Hubungi tim SobatNira bila perlu mengganti paket.`
     - Penutup `AI_REPORT` 100: `Laporan AI baru bisa dibuat lagi bulan depan. Hubungi tim SobatNira bila perlu mengganti paket.`
     - Penutup di bawah 100: `Hubungi tim SobatNira bila perlu mengganti paket.`
   - `REQUESTED`:
     - Isi: `🔐 Tim SobatNira meminta izin membuka data pabrik`, `Alasan: <reason>`, `Permintaan berlaku sampai <dayOf> <clock>.`
     - Penutup: `👉 Setujui atau tolak di aplikasi: Pengaturan › Akses support.`
   - `OPENED`:
     - Isi: `👀 Tim SobatNira mulai membuka data pabrik`, `Izin berlaku sampai <dayOf> <clock>.`
     - Penutup: `👉 Cabut izin kapan saja di aplikasi: Pengaturan › Akses support.`
   - `ENDED`:
     - Judul: `🔒 Akses support berakhir`, atau `🔒 Akses support dicabut` bila `revoked`.
     - Ringkasan: `Selama izin, tim membuka data <views> kali.`, atau `Tim tidak membuka data selama izin.` bila `views = 0`.
     - Penutup: `Riwayat lengkap ada di aplikasi: Pengaturan › Akses support.`
   - `line()` (daftar bundel dan rangkuman) memakai satu baris:
     - `• Kuota <kata benda> <threshold>%` atau `• Kuota <kata benda> habis`
     - `• Tim SobatNira meminta izin akses`
     - `• Tim SobatNira mulai membuka data`
     - `• Akses support berakhir, dibuka <views> kali`
7. **Flutter:** `_newsKinds` mendapat label berikut. APK lama tetap aman karena `if (_newsKinds[kind] case …)` melewati jenis yang tidak dikenal.
   - `'QUOTA': ('Kuota paket', 'Saat kuota nota atau laporan AI mencapai 80% dan 100%')`
   - `'SUPPORT': ('Akses support', 'Permintaan izin dan pemakaian akses oleh tim SobatNira')`
8. **Tidak termasuk:**
   - Status kirim WhatsApp di dashboard admin.
   - Persetujuan izin lewat balasan WhatsApp. Persetujuan tetap di aplikasi.
   - Kabar untuk admin pabrik.
   - Pengiriman ke owner yang belum menyambungkan nomor.

## Global Constraints

- Migrasi baru: `apps/api/migrations/056_whatsapp_platform_news.sql`. Migrasi 046–055 tidak boleh diubah.
- Pola fungsi definer:
  - `SECURITY DEFINER SET search_path=pg_catalog,pg_temp`, dengan semua nama ber-skema.
  - `REVOKE ALL ... FROM PUBLIC,anon,authenticated`.
  - `GRANT EXECUTE ... TO sobatnira_app` di dalam blok `DO $grants$ ... IF to_regrole('sobatnira_app') IS NOT NULL`.
  - Tanda tangan fungsi ditambahkan ke daftar fungsi di `apps/api/scripts/database-runtime-grants.sql`.
- `CHECK` pada `whatsapp_news.kind` dan `whatsapp_links.muted` diperluas di 056 dengan `QUOTA` dan `SUPPORT`. Nama constraint dicek dulu di `pg_constraint`; nama otomatis Postgres biasanya `whatsapp_news_kind_check` dan `whatsapp_links_muted_check`.
- Kegagalan kabar tidak boleh menghentikan pabrik lain. `WhatsAppSchedule.tick` sudah menangkap kegagalan per pabrik, jadi tidak perlu try/catch baru.
- Data uji sintetis. Tidak ada nomor telepon atau email asli.
- Verifikasi:
  - `npm test` di `apps/api` dengan `TEST_DATABASE_URL` untuk tes DB.
  - `flutter analyze` dan `flutter test` di `apps/mobile`.

## Review Focus

1. Satu kejadian tidak boleh dikabarkan dua kali, meski `tick` berjalan berulang atau di dua server. Ini dijaga oleh dedupe key dan kunci advisory per pabrik yang sudah ada. Tes: dua `tick` berturut-turut → satu kabar.
2. Izin yang diganti izin baru tidak boleh menghasilkan kabar "akses berakhir". Tes ada di Task 1.
3. Owner yang membisukan `SUPPORT` tidak menerima pesan. Ini dijaga `planDelivery` yang sudah ada. Tes: `planDelivery` membuang kabar `SUPPORT` yang dibisukan.
4. Admin pabrik tidak pernah menerima kabar kuota atau izin. Tes: `receivers` kabar = jumlah nomor owner saja.
5. Teks alasan dari superadmin bisa berisi format WhatsApp atau baris baru. Teks itu harus dibersihkan `safe()`. Tes ada di Task 2.

---

### Task 1: Migrasi 056 dan fungsi `whatsapp_platform_news`

**Files:**
- Create: `apps/api/migrations/056_whatsapp_platform_news.sql`
- Modify: `apps/api/scripts/database-runtime-grants.sql` (daftar fungsi)
- Test: `apps/api/test/integration/whatsapp-platform-news-database.test.cjs`

**Interfaces:**
- Produces: `sobatnira.whatsapp_platform_news(p_factory uuid, p_since timestamptz) RETURNS TABLE(kind text, dedupe_key text, data jsonb, occurred_at timestamptz)`, sesuai Keputusan 2. `whatsapp_news.kind` dan `whatsapp_links.muted` menerima `QUOTA` dan `SUPPORT`.

- [ ] **Step 1: Tulis tes DB yang gagal.** Ikuti pola setup `test/integration/support-access-database.test.cjs`: migrasi penuh, tenant, pabrik, owner, dan platform admin sintetis. Isi tes:
  - `quota alert becomes one QUOTA row` → kunci `2026-12-01:NOTE:80` dan `data` `{event:'QUOTA',quotaKind:'NOTE',threshold:80,used:8,quota:10,period:'2026-12-01'}`.
  - `pending request is listed, decided or expired request is not` → hanya permintaan `PENDING` yang belum habis, dengan kunci `requested:<id>`.
  - `only the first view of a grant is OPENED` → dua `support.view` dengan `grantId` sama menghasilkan satu baris `opened:<grantId>`.
  - `expired and revoked grants are ENDED with their view count` → izin habis memberi `{revoked:false,views:2}`, izin dicabut memberi `{revoked:true,views:0}`.
  - `a grant replaced by a new grant is not ENDED` → pemanggilan `support_owner_grant` dua kali, lalu hanya izin kedua yang bisa berakhir.
  - `rows before p_since and of other factories are left out`.
  - `whatsapp_news accepts QUOTA and SUPPORT and whatsapp_links.muted accepts them`.
  - `anon and authenticated cannot execute the function` (`has_function_privilege`).
- [ ] **Step 2: Jalankan tes, harus gagal.** `npm run build && node --test test/integration/whatsapp-platform-news-database.test.cjs` dengan `TEST_DATABASE_URL`. Expected: FAIL (fungsi belum ada).
- [ ] **Step 3: Tulis migrasi 056.** Isinya: ubah dua `CHECK`, tulis fungsi `LANGUAGE sql STABLE` (satu `UNION ALL` per jenis), lalu REVOKE/GRANT sesuai Global Constraints. Tambahkan `sobatnira.whatsapp_platform_news(uuid,timestamptz)` ke `database-runtime-grants.sql`.
- [ ] **Step 4: Jalankan tes, harus lulus.** Perintah sama. Expected: semua PASS. Jalankan juga `support-access-database.test.cjs` dan `platform-plans-database.test.cjs`; keduanya tetap PASS.
- [ ] **Step 5: Commit** `feat(api): tambah fungsi kabar WhatsApp kuota dan akses support`.

### Task 2: Kabar `QUOTA` dan `SUPPORT` di API

**Files:**
- Modify:
  - `apps/api/src/whatsapp/links.ts` (`NEWS_KINDS`, `AUDIENCE`)
  - `apps/api/src/whatsapp/news.ts` (`NewsData`)
  - `apps/api/src/whatsapp/copy.ts` (`body`, `line`, `newsText`)
  - `apps/api/src/whatsapp/schedule.ts` (`platformNews`, query `summary`)
- Test:
  - `apps/api/test/whatsapp-delivery.test.cjs` (tes murni)
  - `apps/api/test/whatsapp-schedule.test.cjs` (DB)
  - `apps/api/test/whatsapp-links.test.cjs` (owner melihat `QUOTA`/`SUPPORT` di `kinds`, admin tidak)

**Interfaces:**
- Consumes: `sobatnira.whatsapp_platform_news` dari Task 1.
- Produces: `NewsKind` mencakup `'QUOTA' | 'SUPPORT'`. `NewsData` mendapat field opsional berikut:
  - `event?: 'QUOTA' | 'REQUESTED' | 'OPENED' | 'ENDED'`
  - `quotaKind?: 'NOTE' | 'AI_REPORT'`
  - `threshold?`, `used?`, `quota?`, `views?`: number
  - `period?`, `reason?`, `expiresAt?`: string
  - `revoked?`: boolean
  
  `GET` WhatsApp owner mengembalikan `kinds` yang mencakup keduanya. Task 3 bergantung pada nama jenis ini.

- [ ] **Step 1: Tulis tes teks yang gagal** di `whatsapp-delivery.test.cjs`, memakai `newsText`, `bundleText`, dan `planDelivery` dari `dist`:
  - `quota news at 80 and 100 percent` → teks memuat baris persis dari Keputusan 6 untuk `NOTE` 80 dan `AI_REPORT` 100, tanpa `Balas pesan ini untuk bertanya.`
  - `support request text cleans the reason` → `reason: '*Cek* stok\nlot'` menjadi `Alasan: Cek stok lot`, lalu ada baris penutup `👉 Setujui atau tolak di aplikasi: Pengaturan › Akses support.`
  - `support ended counts views` → `views: 3` memberi `Selama izin, tim membuka data 3 kali.`, dan `views: 0` memberi `Tim tidak membuka data selama izin.`
  - `bundle lines for QUOTA and SUPPORT` → `bundleText` memuat `• Kuota nota 80%` dan `• Akses support berakhir, dibuka 3 kali`.
  - `muted SUPPORT is dropped` → `planDelivery` dengan `muted: ['SUPPORT']` menaruh id kabar itu di `drop`.
- [ ] **Step 2: Jalankan, harus gagal.** `npm run build && node --test test/whatsapp-delivery.test.cjs`. Expected: FAIL.
- [ ] **Step 3: Implementasikan jenis, data, dan teks.**
  - `links.ts`: tambah kedua jenis beserta `AUDIENCE` owner-only.
  - `news.ts`: tambah field `NewsData` di atas.
  - `copy.ts`: tambah `case` di `body()` dan `line()`. Di `newsText`, tambah baris penutup khusus `QUOTA`/`SUPPORT` sesuai Keputusan 6.
- [ ] **Step 4: Jalankan, harus lulus.** Perintah sama. Expected: PASS.
- [ ] **Step 5: Tulis tes jadwal yang gagal** di `whatsapp-schedule.test.cjs`, memakai `fixture` yang ada. Isi `quota_alerts` dan baris izin lewat `f.admin`.
  - `quota alert and support request reach the owner once` → setelah dua `tick`, `f.news('QUOTA')` dan `f.news('SUPPORT')` masing-masing berisi satu baris dengan `receivers` 1 (hanya owner), dan kunci sesuai Keputusan 2.
  - `platform news alone does not make a shift summary` → bila hanya ada kabar `QUOTA` di sif itu dan pabrik tanpa kloter maupun tugas, `f.news('SUMMARY')` tetap kosong.
- [ ] **Step 6: Implementasikan `platformNews(db, access, now)`** di `schedule.ts`, dan panggil di dalam transaksi `factory()` setelah `requests.overdue`. Fungsi ini memanggil `whatsapp_platform_news(factoryId, now − 1 hari)` lalu `recordNews` untuk tiap baris. Ubah query di `summary()` menjadi `kind NOT IN ('SUMMARY','QUOTA','SUPPORT')`.
- [ ] **Step 7: Jalankan, harus lulus.** `npm run build && node --test test/whatsapp-schedule.test.cjs test/whatsapp-links.test.cjs test/whatsapp-delivery.test.cjs test/whatsapp-outbox.test.cjs` dengan `TEST_DATABASE_URL`, lalu `npm test`. Expected: 0 fail.
- [ ] **Step 8: Commit** `feat(api): kabarkan kuota dan akses support ke owner lewat WhatsApp`.

### Task 3: Label Flutter dan dokumentasi

**Files:**
- Modify:
  - `apps/mobile/lib/features/pengaturan/whatsapp_page.dart` (`_newsKinds`)
  - `docs/admin-dashboard.md` (bagian baru "Notifikasi WhatsApp (Fase 6)")
  - `docs/superpowers/plans/2026-12-10-superadmin-master-plan.md` (tautan rencana, bagian Fase 6)
- Test: `apps/mobile/test/features/pengaturan/whatsapp_page_test.dart`

**Interfaces:**
- Consumes: nama jenis `QUOTA`/`SUPPORT` dari Task 2.

- [ ] **Step 1: Tulis tes widget yang gagal.** Dengan `_Server()..kinds = ['TRUCK_IN','QUOTA','SUPPORT']`, tes `owner sees quota and support switches` mengharapkan `find.text('Kuota paket')` dan `find.text('Akses support')` masing-masing satu. Mematikan `Akses support` mengirim `muted` yang berisi `SUPPORT`; ikuti pola tes bisukan yang sudah ada di file itu.
- [ ] **Step 2: Jalankan, harus gagal.** `flutter test test/features/pengaturan/whatsapp_page_test.dart`. Expected: FAIL.
- [ ] **Step 3: Tambah dua label** sesuai Keputusan 7.
- [ ] **Step 4: Jalankan, harus lulus.** Jalankan `flutter analyze` (No issues found) dan `flutter test` (semua PASS).
- [ ] **Step 5: Dokumentasi.**
  - Di `admin-dashboard.md`, tulis bagian "Notifikasi WhatsApp (Fase 6)":
    - Kejadian yang dikabarkan (Keputusan 2), kepada siapa, dan aturan kirimnya (Keputusan 3–5).
    - Contoh teks: satu baris judul per jenis.
    - Syarat aktif: `WHATSAPP_ROLES_ENABLED=true` dan `DOCUMENT_WORKER_ENABLED=true`.
    - Urutan rilis: migrasi 056, grants, API, APK.
    - Batasan: jendela 1 hari, tertunda oleh rangkuman sif, owner tanpa nomor tersambung tidak menerima kabar.
  - Di rencana induk:
    - Tambah Fase 6 ke daftar "Rencana yang sudah selesai" (setelah selesai) dan "Rencana rinci berikutnya".
    - Tambah bagian singkat `## Fase 6. Notifikasi WhatsApp` dengan cakupan dan kriteria terima: kabar sampai sekali ke owner, menghormati bisukan dan jam tenang, admin tidak menerima.
- [ ] **Step 6: Commit** `feat(mobile): label kabar kuota dan akses support; docs Fase 6`.
