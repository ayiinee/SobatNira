# Lingkungan staging demo

Staging adalah salinan lengkap SobatNira untuk demonstrasi. Lingkungan ini memakai project Supabase sendiri dan hanya berisi satu pabrik demo yang bersih. Database showcase Mojoagung (`vimmrnccaiweovnydybq`) tidak dipakai di sini.

Isi staging setelah seed:

| Data | Isi |
| --- | --- |
| Tenant dan pabrik | `Usaha Demo SobatNira` / `Pabrik Demo SobatNira` |
| Akun | `admin.staging@example.invalid` (admin), `owner.staging@example.invalid` (owner), `superadmin.staging@example.invalid` (superadmin platform) |
| Operator WhatsApp | `Operator Demo` dengan nomor dari `STAGING_OPERATOR_PHONE` |
| Master | 2 pemasok, 2 jenis tebu, wajan W1–W3 (200 L), grade A–C, paket `DEMO` aktif |
| Transaksi | Kosong: tanpa kloter, nota, batch, stok, laporan, atau audit |

Kata sandi akun disimpan di `.tmp/staging/demo-accounts.json`. File ini privat dan diabaikan Git, jadi jangan dibagikan di chat atau dokumen.

## 1. Siapkan `.env.staging`

1. Salin `.env.staging.example` menjadi `.env.staging` di akar repo.
2. Isi `SOBATNIRA_STAGING_PROJECT_REF` dengan ref project staging.
3. Isi `SUPABASE_URL`, kunci publishable dan secret, serta `DATABASE_URL` pooler dari dashboard project staging.
4. Isi R2. Bucket staging terpisah paling aman. Staging boleh memakai bucket showcase karena kunci objek berbasis hash atau ID tenant, tetapi jangan jalankan `reconcile-media.js` dengan mode cleanup dari staging: skrip itu menghapus foto yang tidak dikenal database staging, termasuk foto showcase.
5. Isi `STAGING_OPERATOR_PHONE` dengan nomor WhatsApp operator demo.
6. Untuk demo dengan nomor bebas, isi `OPEN_OPERATOR_FACTORY_ID` di API staging dengan ID pabrik demo. Nomor yang belum dikenal otomatis menjadi operator aktif pabrik itu saat pesan pertama. Nomor yang dinonaktifkan admin tetap diblokir. Jangan isi variabel ini di produksi.

Setiap skrip staging memeriksa `SOBATNIRA_DEPLOYMENT=staging`. Skrip juga memastikan `SUPABASE_URL` dan `DATABASE_URL` menunjuk ref yang sama. Project showcase dan project lama selalu ditolak.

## 2. Migrasi dan seed

Jalankan dari `apps/api`:

```powershell
npm run staging:migrate
npm run staging:seed
npm run staging:seed -- --apply
npm run staging:check
```

`staging:migrate` memeriksa target staging lebih dulu, termasuk `DATABASE_MIGRATION_URL` bila diisi, lalu menjalankan migrasi bisnis dan OCR. Perintah `staging:seed` tanpa `--apply` hanya dry-run, jadi semua perubahan database di-rollback. Bila API memakai role runtime terpisah, jalankan `scripts/database-runtime-grants.sql` sebagai pemilik database setelah migrasi. `staging:check` harus menampilkan `Staging siap demo.`

Lalu periksa advisor keamanan dan performa project staging di dashboard Supabase.

## 3. Deploy Railway

Buat tiga service di satu environment Railway `staging`. Isi variabelnya dari `.env.staging`.

| Service | Sumber | Catatan |
| --- | --- | --- |
| `api-staging` | `Dockerfile` di akar repo | `NODE_ENV=production`, `SOBATNIRA_MODE=connected`. Cek `/health`. |
| `ai-staging` | `apps/ai` | Token internal sama dengan `AI_SERVICE_INTERNAL_TOKEN` di API. |
| `admin-staging` | `apps/admin`, `npm run build`, sajikan `dist/` | Isi `VITE_API_BASE_URL`, `VITE_SUPABASE_URL` dan `VITE_SUPABASE_PUBLISHABLE_KEY` milik staging. |

Tambahkan domain admin dan web Flutter ke `CORS_ORIGINS` di `api-staging`. Arahkan bridge WhatsApp/OpenClaw untuk akun demo ke `api-staging` melalui `SOBATNIRA_API_URL`. Satu nomor WhatsApp hanya boleh terhubung ke satu lingkungan pada satu waktu.

### Demo utama memakai service Railway yang sudah ada

Demo utama berjalan di web Flutter `https://sobatnira-web-production.up.railway.app` dengan API `https://sobatnira-api-production.up.railway.app`. Service itu dipindahkan ke database staging; tidak perlu membuat service baru.

1. Di service API, ganti hanya `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_PASSWORD` dan `DATABASE_URL` dengan nilai staging, lalu redeploy. Token internal, R2, Redis, AI dan `CORS_ORIGINS` tetap, agar bridge WhatsApp dan layanan AI yang sudah tersambung tetap bekerja.
2. Build ulang web Flutter dengan konfigurasi publik dari `.env.staging` (bagian 4, `flutter build web`), karena URL dan publishable key Supabase tertanam saat build.
3. Pastikan `/health` API menjawab `ok`, lalu masuk ke web sebagai admin staging.
4. Bridge WhatsApp dan OCR berjalan di VPS (service user `sobatnira-openclaw` dan `sobatnira-ai`). `SOBATNIRA_API_URL` bridge dan `OCR_MEDIA_BASE_URL` OCR mengarah ke API Railway. OCR dibuka lewat Caddy di `https://ai.16-179-87-209.sslip.io`, dan `AI_BASE_URL` di Railway mengarah ke sana. Hanya satu bridge yang boleh tersambung ke nomor bot. Matikan bridge lokal sebelum demo.
5. Kirim satu foto nota dari WhatsApp operator ke nomor bot. Nota harus muncul sebagai draf di web admin.

Setelah merge `main`, jalankan `npm run staging:migrate` lagi sebelum deploy API. Endpoint `/internal/v1/whatsapp/ready` mengembalikan 503 bila ada migrasi bisnis yang belum terpasang, dan bridge berhenti menerima foto.

Setelah pindah, data showcase di project lama tidak lagi tampil di web ini.

## 4. Aplikasi Flutter

Buat konfigurasi publik dari `.env.staging` di akar repo, lalu build APK:

```powershell
$env:SOBATNIRA_ENV_FILE='.env.staging'; node .\tools\mobile_config.mjs; Remove-Item Env:SOBATNIRA_ENV_FILE
cd apps/mobile
flutter build apk --release --dart-define-from-file=../../.tmp/mobile/public-defines.json
```

## 5. Login pertama superadmin

Buka admin staging dan masuk sebagai `superadmin.staging@example.invalid`. Lalu daftarkan TOTP di aplikasi authenticator. Halaman **Tenant & pabrik** menampilkan `Pabrik Demo SobatNira` dengan badge `1 pabrik tidak aktif` dan `Akses sinkron`. Badge berubah menjadi `Aktif digunakan` setelah nota pertama disahkan.

## 6. Gladi dan reset

Lakukan gladi alur penuh:

1. Operator mengirim nota sintetis.
2. Admin mengesahkan nota.
3. Admin mencatat produksi.
4. Owner membuka laporan.

Sebelum demo, kembalikan staging ke kondisi bersih:

```powershell
npm run staging:reset -- --apply --confirm <project-ref>
npm run staging:check
```

Hentikan worker dokumen di `api-staging` sebelum reset agar tidak terjadi lock wait. Reset mengosongkan semua tabel transaksi, mengembalikan anggota, operator, paket, dan versi master pabrik demo ke kondisi seed, lalu menjalankan seed lagi. Akun, keanggotaan, superadmin, operator, master data, dan paket tetap ada. Reset tidak menghapus file foto di bucket R2. Tautan WhatsApp owner/admin dan registrasi push Android ikut terhapus, jadi sambungkan ulang setelah reset. Tenant atau pabrik tambahan yang dibuat saat gladi tidak dihapus; `staging:check` akan menandainya di `Tenant tunggal`.

Service API Railway masih terhubung ke branch GitHub `feat/kloter-production-review`. Setiap perubahan variabel memicu redeploy dari branch itu, bukan dari kode `main`. Setelah mengubah variabel, deploy ulang kode `main` dengan `railway up`, lalu periksa `/internal/v1/whatsapp/ready`.

Bridge VPS memuat plugin dari `~/sobatnira/plugin-staging`, bukan dari rilis showcase. Setelah plugin `apps/api/integrations/openclaw` berubah, salin ulang filenya ke direktori itu lalu jalankan `systemctl --user restart sobatnira-openclaw`. Konfigurasi sebelumnya tersimpan di `~/.openclaw-sobatnira/openclaw.json.before-plugin-staging`.
