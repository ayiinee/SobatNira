# Retensi penyimpanan SobatNira

## Perilaku dari migrasi 042

- Ekspor PDF/XLSX baru berlaku 30 hari dari status `READY`. Unduhan atau snapshot
  kedaluwarsa mengembalikan HTTP 410 setelah otorisasi pemohon asli. Flutter
  menampilkan status `EXPIRED` dan memungkinkan permintaan baru. Unduhan ekspor
  lama tetap mengikuti jadwal sebelumnya sampai backfill disetujui.
- Owner membaca aturan unduh dan penyimpanan nota di Pengaturan → Pelajari masa
  simpan. Bagian Penundaan untuk pemeriksaan menjelaskan akibat pengecualian dan
  menyediakan pembuatan serta pengakhiran penundaan. API tersedia di
  `/tenants/:tenantId/factories/:factoryId/retention`. Penahanan mencakup
  pabrik, satu dokumen atau perusahaan. Penahanan perusahaan hanya dapat dibuat
  atau dilepas oleh akun yang memiliki peran owner di semua pabrik aktifnya.
  Penahanan dokumen juga melindungi ekspor pabrik karena satu ekspor dapat
  mencakup beberapa dokumen.
- API daftar arsip menampilkan kloter nonsintetis yang masih tertutup dan sudah
  mencapai 12 bulan. Detail membaca ID nota OCR penerimaan dan penggilingan,
  serta batch sah dari tabel sumber. Setelah lima tahun, status menjadi
  `CLASSIFICATION_REQUIRED` untuk ditinjau. Pembukaan ulang mengeluarkan kloter
  dari daftar tersebut. Data produksi tetap menjadi sumber saldo dan laporan.
  Pengguna mencari riwayat produksi melalui menu Kloter.
- Halaman Ekspor laporan menyediakan bagian Laporan yang sudah dibuat dengan
  halaman berisi 20 ekspor akun pemohon pada pabrik aktif. File siap diunduh
  menampilkan sisa hari, tanggal batas unduh, serta tombol PDF dan Excel.
  Status kedaluwarsa, gagal, dan sedang diproses ditampilkan sesuai hasil server.
  Endpoint `GET report-exports?beforeId=...` menggunakan cursor agar baris
  dengan waktu pembuatan sama tetap dapat ditelusuri tanpa pengulangan.
- Penonaktifan admin dari Pengaturan juga mencabut sesi agen dan pemasangan
  notifikasi pekerjaan untuk admin itu di pabrik yang dituju. Akses pabrik
  lain dan riwayat pengesahan mengikuti scope masing-masing.
- Worker pembersihan ekspor menghapus objek privat dan membersihkan snapshot
  serta target pengiriman setelah memastikan hold dan lease pengiriman aman.
  Job terminal yang sudah dibersihkan kehilangan metadata idempotensinya setelah
  90 hari dari waktu selesai. Catatan pemusnahan bertahan setelah job dihapus.
- Worker orphan hanya memproses objek yang dapat dipetakan ke tenant dan
  pabrik melalui manifest upload yang belum terpasang. Ambang umur minimum
  tujuh hari diikuti jeda 48 jam, pengecekan ulang manifest dan referensi, serta
  verifikasi identitas objek. Objek yang tidak dikenal tetap ditinjau lewat
  [inventaris baca-saja](storage-audit.md).

## Aktivasi pilot

Migrasi 044 menambahkan pengingat batas unduh untuk pemilik yang meminta ekspor.
API `GET report-exports/expiry-reminders` mengembalikan laporan yang masih dapat
diunduh dengan sisa waktu maksimal tujuh hari. Popup setelah masuk memakai tahap
7, 3, dan 1 hari. `POST report-exports/expiry-reminders/seen` menyimpan tahap yang
sudah ditampilkan per laporan dan pemilik. Pengingat tetap tersedia lewat tombol
notifikasi Beranda setelah popup ditutup. Tanggal berasal dari server. Pengingat
berlaku untuk ekspor baru yang memiliki jadwal retensi dan memerlukan fitur ekspor
aktif. Ini adalah notifikasi dalam aplikasi.

1. Jalankan migrasi bisnis dan OCR di staging. Pada staging dengan identitas
   pabrik bertanda tangan, terapkan ulang `database-factory-isolation.sql` sebagai
   identitas deployment supaya worker rekonsiliasi dapat memetakan pabrik ke
   perusahaan. Verifikasi endpoint owner, hasil inventaris, serta klasifikasi
   objek dengan data sintetis.
2. Biarkan `RETENTION_REPORT_PURGE_ENABLED` dan `RETENTION_ORPHAN_PURGE_ENABLED`
   bernilai `false` selama simulasi pilot 14 hari. Bandingkan inventaris
   dengan job pengiriman, foto revisi historis, dan manifest yang masih aktif.
3. Latih pemulihan PostgreSQL dan R2. Simpan salinan daftar pemusnahan di luar
   cadangan yang akan dipulihkan dan rekonsiliasi objek sebelum membuka layanan
   hasil restore. Pastikan kredensial worker hanya berlaku untuk bucket pilot
   dan dapat membaca metadata serta menghapus objek.
4. Isi `RETENTION_PILOT_TENANT_ID` dengan UUID tenant yang disetujui. Aktifkan
   tiap sakelar secara terpisah. Setiap worker memproses maksimal satu objek
   orphan atau satu job ekspor per menit per instance. Pantau event
   `report_content_purged`, `orphan_retention`, dan kegagalan tick. Kembalikan
   sakelar ke `false` dan restart worker untuk menghentikan pemrosesan baru.
   Pertahankan aturan multipart bawaan R2.

## Cakupan lanjutan

Pembuatan paket arsip resmi dan serah terima, persetujuan pemusnahan arsip,
permintaan penghapusan data pribadi, jendela offboarding perusahaan 90 hari,
serta pembersihan staging OpenClaw, payload OCR mentah dan log memerlukan
alur tersendiri. Dokumen sumber, foto yang tertaut, dan catatan produksi tetap
disimpan. Perluasan retensi kelas resmi mengikuti klasifikasi dan prosedur
arsip yang disetujui pelanggan.
