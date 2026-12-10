# Desain dashboard superadmin SobatNira

Status: disetujui 10 Desember 2026. Disusun dari sesi brainstorming 9–10 Desember 2026. Turunan finalnya: [PRD final dan rencana induk](../plans/2026-12-10-superadmin-master-plan.md).

## Maksud dan alasan

SobatNira diarahkan menjadi Vertical SaaS untuk pabrik gula merah tebu (lihat `docs/internal/business.md`). Tim butuh satu tempat untuk memantau bisnis yang berjalan dari sisi bisnis maupun teknis, sekaligus mengelola tenant, paket, kuota, dan akses. Dashboard superadmin menjadi alat kerja utama tim internal.

Kondisi saat desain ini ditulis:

- Tahap pilot di satu lokasi pabrik. Urutan bisnis: pilot satu pabrik, uji tenant sintetis kedua, baru perluasan.
- Tabel `tenants`, `factories`, `tenant_memberships`, `factory_memberships` sudah ada. Role pabrik hanya `admin` dan `owner`.
- Belum ada konsep superadmin, paket, kuota, tagihan, maupun pencatatan biaya per dokumen.
- Harga dan kuota komersial masih butir terbuka di register keputusan internal (Pilot/SaaS).

Prinsip pemandu: setiap metrik di dashboard harus bisa memicu tindakan. Metrik yang tidak mengubah keputusan apa pun tidak dibangun.

## Tujuan

1. Memantau adopsi pabrik, kualitas AI/OCR, pemakaian, biaya layanan, dan kesehatan sistem dalam satu dashboard.
2. Mengelola tenant, pabrik, user tenant, paket, dan kuota tanpa menyunting database secara manual.
3. Mengukur biaya variabel per nota dan per tenant, sesuai permintaan `business.md`, sebelum harga ditetapkan.
4. Memberi akses support ke data mitra hanya dengan izin owner, dengan jejak audit yang bisa dilihat owner.

## Bukan tujuan

- Payment gateway dan penagihan otomatis. Tagihan dicatat manual sampai harga diputuskan.
- Health score pelanggan. Ditunda sampai ada cukup tenant dan riwayat churn untuk mengkalibrasinya.
- Tiket support dan broadcast pengumuman. Support mitra tetap lewat WhatsApp.
- Banyak peran internal (bisnis, support, teknis). Saat ini hanya satu peran superadmin.
- Grafik observability detail. Dashboard hanya menampilkan ringkasan status dan menautkan ke Railway/Sentry.

## Anti-tujuan (gagal walau berfungsi)

- Superadmin bisa membuka isi nota, margin, atau laporan produksi mitra tanpa izin owner yang aktif.
- Intake nota terblokir karena kuota habis, sehingga rantai traceability kloter/batch putus.
- Kuota menghukum mitra atas foto buram, kirim ulang, atau kegagalan OCR yang menjadi tanggung jawab SobatNira.
- Browser admin memegang `service_role` key atau mengakses database/Supabase langsung, melewati otorisasi NestJS.
- Dashboard penuh grafik tetapi tidak dipakai untuk mengambil keputusan.

## Keputusan yang sudah diambil

| Topik | Keputusan |
| --- | --- |
| Repo | Satu repo, aplikasi baru `apps/admin`. |
| Deploy | Terpisah. `apps/mobile` tetap APK, `apps/admin` sebagai web statis di domain sendiri, `apps/api` tetap di Railway. |
| UI | React + Vite (SPA). Bukan Next.js, karena dashboard internal di balik login tidak butuh SSR atau SEO. |
| API | Semua data lewat modul baru `/platform/*` di NestJS. Tidak ada akses database langsung dari browser. |
| Peran | Satu peran superadmin. Struktur izin disiapkan sebagai pemetaan peran ke modul agar bisa dipecah nanti. |
| Akses data mitra | Default agregat. Isi data hanya dengan izin owner yang berbatas waktu, read-only, dan tercatat di audit. |
| Satuan kuota | Per nota yang disahkan, ditambah per laporan AI. Foto, halaman OCR, dan panggilan Gemini dicatat sebagai biaya internal, bukan kuota. |
| Kuota habis | Batas lunak. Intake tidak pernah diblokir. Peringatan di 80% dan 100%, kelebihan dicatat sebagai overage. Hanya laporan AI yang boleh dibatasi keras. |
| Pemegang paket | Per pabrik, sesuai rancangan langganan per lokasi pabrik/cabang di `business.md`. Tenant dengan beberapa pabrik memegang beberapa paket. |
| BI siap pakai | Metabase/BI langsung ke database tidak dipakai, karena melewati otorisasi NestJS. Boleh dipertimbangkan nanti hanya untuk view agregat khusus. |

## Pendekatan yang dipertimbangkan

**Repo.** Repo terpisah ditolak. Fitur seperti izin akses owner dan metering kuota menyentuh migrasi, NestJS, Flutter, dan admin sekaligus. Di satu repo, perubahan itu masuk satu PR dan dites CI bersama. Repo terpisah baru layak bila admin dipegang tim lain dengan hak akses kode berbeda, ada kewajiban audit untuk memisahkan kode internal, atau admin memiliki backend sendiri.

**UI.** Dua kandidat:

- Flutter web. Satu stack dengan aplikasi mobile dan bisa memakai ulang `sobatnira_ui.dart`. Kelemahannya: engine render beberapa MB di load awal, teks di canvas (Ctrl+F dan salin terbatas), serta ekosistem tabel dan grafik lebih sedikit.
- React + Vite (dipilih). Load awal kecil dan bisa dipecah per halaman, virtualisasi tabel matang, grafik lengkap, perilaku browser alami. Biayanya: stack keempat di repo dan butuh pemilik area web.

React dipilih karena dashboard admin berbentuk tabel, filter, ekspor, dan banyak tab, serta ditujukan untuk jangka panjang.

**Akses data mitra.** Agregat saja lebih aman tetapi menyulitkan support. Agregat + izin owner dipilih karena kalimat "tim kami tidak bisa melihat margin Anda tanpa izin" menjadi nilai jual.

**Satuan kuota.** Per foto dekat dengan biaya tetapi membebani mitra atas kegagalan OCR. Flat per pabrik membuat tim buta terhadap pabrik yang mahal. Per nota disahkan dipilih karena sesuai nilai yang dibeli owner dan menjaga insentif tim untuk memperbaiki kualitas OCR.

**Kuota habis.** Blokir keras merusak traceability. Masa tenggang tetap punya titik ketika data bisa bolong. Batas lunak dipilih.

## Modul

Modul dikelompokkan menjadi empat area navigasi.

### Keamanan

**Akses dan audit superadmin** (fondasi, dibangun pertama)

- Tabel `platform_admins` terpisah dari `factory_memberships`. Akun ditambahkan langsung di database, tanpa form pendaftaran.
- (Keputusan penulis) Akun superadmin adalah akun Supabase tersendiri di proyek yang sama dan tidak boleh sekaligus menjadi anggota pabrik. Syarat MFA hanya diterapkan oleh guard `platform`, sehingga login aplikasi mobile tidak berubah.
- Login lewat Supabase Auth dengan MFA wajib. Guard NestJS menolak sesi superadmin tanpa level AAL2.
- Policy akses baru `platform` di `AccessGuard`. Route `/platform/*` tidak menerima bypass `x-dev-*`.
- Tabel audit platform: siapa, kapan, aksi apa, target tenant/pabrik, dan alasan bila ada. Setiap aksi tulis dan setiap pembukaan data mitra tercatat.
- Pemetaan peran ke modul disimpan di kode NestJS. Saat ini hanya peran `superadmin` dengan akses ke semua modul.
- Rate limit pada `/platform/*`.

**Izin akses support**

- Hanya owner pabrik yang bisa memberi izin, lewat aplikasi Flutter. Admin pabrik tidak bisa.
- Izin berlaku per pabrik dengan durasi pilihan owner (24 jam atau 7 hari). Owner bisa mencabut kapan saja.
- Dua jalur: owner memberi izin sendiri, atau superadmin mengirim permintaan berisi alasan lalu owner menyetujui atau menolak.
- Akses support read-only. Superadmin tidak bisa mengesahkan, mengubah, atau menghapus data mitra.
- Data yang boleh dibuka dengan izin: isi nota dan revisinya, foto nota asli, laporan produksi, dan margin. Kredensial dan token tidak pernah ditampilkan.
- Owner bisa melihat riwayat akses dan permintaan izin di Flutter.
- (Keputusan penulis) Ringkasan lewat WhatsApp ditunda. Skema saat ini hanya menyimpan nomor operator (`operator_contacts`), dan notifikasi keluar terikat ke percakapan operator (`whatsapp_notices`). Mengirim ke owner butuh model kontak owner, persetujuan owner, dan dukungan pesan keluar di bridge.

### Pelanggan

**Tenant dan pabrik**

- Daftar tenant dengan pabrik, status, paket, pemakaian kuota bulan berjalan, dan tanggal nota sah terakhir.
- Detail tenant: pabrik, anggota, paket, riwayat pemakaian, dan riwayat audit.
- Aksi: buat tenant, tambah pabrik, suspend dan aktifkan kembali.
- Suspend memakai `is_active` yang sudah ada. Pembuat perlu memastikan jalur WhatsApp, worker OCR, dan ekspor laporan ikut menghormati status ini, bukan hanya API.

**User tenant**

- Daftar admin, owner, dan operator per pabrik beserta status aktif dan aktivitas terakhir.
- Akses pabrik saat ini tersebar di tiga tempat: `factory_memberships` (API), `review_memberships` (review OCR, tanpa cek status tenant/pabrik), dan `operator_contacts` (operator WhatsApp, bukan user Supabase).
- (Keputusan penulis) Menonaktifkan admin/owner menutup `factory_memberships` dan `review_memberships` dalam satu transaksi. Operator dinonaktifkan lewat `operator_contacts` dengan jejak audit yang sudah ada.
- Aksi: undang owner/admin baru, nonaktifkan, dan aktifkan kembali. Tidak ada impersonation.
- Undangan: superadmin mengisi email, pabrik, dan role. NestJS memanggil Supabase Auth admin API untuk mengirim undangan email, lalu mengisi `tenant_memberships`, `factory_memberships`, dan `review_memberships` dalam satu transaksi. Undangan yang gagal dikirim tidak meninggalkan membership setengah jadi. Email yang sudah punya akun cukup ditambahkan membership-nya.
- `service_role` key hanya ada di environment server NestJS dan tidak pernah dikirim ke `apps/admin`.

**Adopsi produk** (prioritas tinggi di tahap pilot)

- Pabrik aktif mingguan: pabrik dengan minimal satu nota disahkan dalam 7 hari terakhir.
- Aktivasi: waktu dari tenant dibuat sampai nota pertama disahkan.
- Funnel per pabrik: foto diterima, draf OCR jadi, direvisi admin, disahkan.
- Median waktu dari foto diterima sampai nota disahkan.
- Pemakaian laporan: jumlah ekspor laporan dan sesi agen owner per pabrik.
- Peringatan: pabrik yang tidak mengirim nota selama N hari.

### Operasional

**Kualitas AI/OCR**

- (Keputusan penulis) Semua metrik nota diambil dari jalur WhatsApp/OCR nyata (`document_revisions`, `document_approvals` di `migrations/ocr/`). Jalur `intake_documents` ber-`source='synthetic'` tidak dihitung karena hanya data demo.
- Persentase nota yang disahkan tanpa koreksi manusia. Koreksi adalah field dengan `source` `ADMIN_CORRECTION` atau `OPERATOR_CORRECTION` di data ekstraksi. Keduanya ditampilkan terpisah.
- Field yang paling sering dikoreksi, per tipe nota (Nota Kedatangan Truk, Nota Produksi).
- Tingkat kegagalan job OCR, latensi p50/p95, dan persentase pemakaian fallback Gemini.
- Rata-rata foto per nota yang disahkan, dengan alarm di atas batas wajar.

**Usage dan kuota**

- Pemakaian per pabrik per bulan: nota disahkan dan laporan AI (dihitung kuota), serta foto, halaman OCR, panggilan Gemini, pesan WhatsApp, dan storage (dicatat sebagai biaya).
- (Keputusan penulis) Satu kuota nota adalah satu dokumen yang pertama kali disahkan. Revisi baru, foto pembaruan Nota Produksi, dan pengesahan ulang setelah dikembalikan tidak menambah kuota. Kunci idempotensinya adalah ID dokumen.
- (Keputusan penulis) Satu kuota laporan AI adalah satu `report_exports` yang diminta lewat agen owner. Ekspor PDF dari layar Laporan di Flutter tidak dihitung. Saat kuota laporan AI habis, agen owner membalas bahwa kuota bulan ini sudah terpakai dan tidak membuat laporan baru.
- Membutuhkan tabel pencatatan pemakaian baru yang ditulis oleh jalur intake, OCR, fallback Gemini, dan ekspor laporan. Pencatatan harus idempoten terhadap retry.
- Status kuota per pabrik dengan peringatan di 80% dan 100%. Peringatan tampil di dashboard dan di aplikasi Flutter owner. Pengiriman lewat WhatsApp mengikuti penundaan yang sama dengan ringkasan izin akses.
- Overage dicatat per periode tagihan.

**System monitoring** (versi tipis)

- Status ringkas API, layanan AI, worker, dan bridge WhatsApp.
- Antrean job yang tertahan dan job gagal terakhir.
- Tautan ke Railway dan Sentry untuk grafik detail.

### Bisnis

**Plan dan subscription** (versi tipis)

- Katalog paket (misalnya Reguler dan Intensif) dengan kuota nota dan laporan AI per bulan.
- Penetapan paket ke pabrik dengan masa aktif dan status (trial, aktif, berakhir).
- Pencatatan tagihan manual: nomor, periode, nominal, status bayar.
- Angka harga dan kuota diisi dari data, tidak ditulis di kode, karena masih menunggu keputusan.

**Biaya per tenant**

- Tarif biaya per satuan (halaman OCR, panggilan Gemini, pesan, GB storage) disimpan sebagai data yang bisa diubah superadmin.
- Biaya variabel per nota disahkan dan per tenant per bulan.
- Margin kotor per tenant: pendapatan paket dikurangi biaya variabel.

**Overview BI** (halaman depan, versi tipis)

- Indikator awal diutamakan: pabrik aktif mingguan, nota disahkan, persentase nota tanpa koreksi, biaya per nota.
- MRR, logo churn, dan NRR tetap ditampilkan dari data paket, dengan catatan bahwa angkanya belum bermakna selama tenant masih sedikit.

## Urutan rilis (usulan)

| Fase | Isi | Hasil yang bisa dipakai |
| --- | --- | --- |
| 0. Fondasi | `platform_admins`, MFA, policy `platform`, audit platform, kerangka `apps/admin` dengan login, job CI | Superadmin bisa login dengan aman |
| 1. Pantau | Tenant dan pabrik (baca), user tenant (baca), adopsi, kualitas AI, system monitoring | Kondisi pilot terlihat dari data yang sudah ada |
| 2. Metering dan biaya | Tabel pencatatan pemakaian, instrumentasi jalur intake/OCR/Gemini/laporan, modul usage dan biaya | Biaya per nota terukur |
| 3. Kelola | Buat tenant/pabrik, undang owner/admin lewat email, suspend, nonaktifkan user, katalog paket, penetapan paket, peringatan kuota, overage, tagihan manual | Onboarding dan paket tanpa SQL manual |
| 4. Izin akses support | Tabel izin, endpoint owner, layar Flutter, alur permintaan, tampilan support read-only | Support bisa membantu mitra dengan izin |
| 5. Overview BI | MRR, churn, NRR, halaman depan lengkap | Ringkasan bisnis satu layar |

Fase 1 dulu karena hanya membaca data yang sudah ada dan langsung berguna untuk pilot. Metering (fase 2) mendahului paket (fase 3) karena kuota dan tagihan butuh data pemakaian.

## Batasan

- Semua otorisasi dan kalkulasi resmi berada di NestJS (`AGENTS.md`).
- Perubahan skema berupa migrasi berversi di `apps/api/migrations`. Tabel baru mengikuti pola yang ada: skema `sobatnira`, RLS aktif, dan `REVOKE` dari `anon` serta `authenticated`.
- Fixture dan data uji bersifat sintetis. Data mitra, nota asli, dan kredensial tetap di luar Git.
- `apps/admin` di-deploy sebagai web statis. Hanya `VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, dan publishable key yang boleh masuk build.
- Domain admin ditambahkan ke `CORS_ORIGINS`. CORS bukan pengaman; pengamannya policy `platform`.
- Perubahan kontrak antarlayanan dirilis dengan urutan: migrasi dan API dulu, lalu admin atau APK.

## Diserahkan ke pembuat

- Pustaka UI di `apps/admin`. Usulan awal: TanStack Query, TanStack Table + Virtual, ECharts, shadcn/ui, Supabase Auth JS.
- Hosting statis. Usulan awal: Cloudflare Pages dengan preview deploy per PR dan SPA fallback.
- Bentuk tabel baru (pencatatan pemakaian, paket, izin akses, audit platform) dan endpoint `/platform/*`.
- Cara menghitung metrik dari tabel yang ada, termasuk agregasi yang perlu view atau indeks tambahan.
- Ambang hari untuk peringatan pabrik tidak aktif dan batas wajar foto per nota, selama bisa diubah sebagai data.

## Pertanyaan terbuka

- Siapa pemilik area `apps/admin`. Belum ada pemilik area web di register keputusan.
- Harga paket, isi kuota Reguler dan Intensif, dan tarif overage. Menunggu keputusan Pilot/SaaS.
- Tarif biaya per satuan dari provider OCR, Gemini, WhatsApp, dan storage.
