# Alur Kloter Mengikuti UI yang Sudah Ada

**Acuan:** arahan tim 2026-12-19. UI tidak didesain ulang; backend menyesuaikan alur UI Kloter yang sudah ada. Percobaan sebelumnya (kartu dan halaman tinjau baru) sudah di-revert.

## Alur yang dituju

1. Operator mengirim nota penerimaan, lalu KIRIM. Kloter langsung ada di Kloter → Perlu Ditinjau. Tab Tebu masuk berstatus "Belum disahkan".
2. Operator mengirim nota produksi yang nota tempelnya cocok, lalu KIRIM. Nota itu tampil di tab Penggilingan kloter yang sama.
3. Admin membuka kloter dan menekan tombol yang sudah didesain: **Verifikasi tebu masuk**, lalu **Verifikasi penggilingan**.
4. Setelah tebu masuk, penggilingan, dan semua batch sah, kloter pindah ke **Tuntas** dengan label "Tervalidasi", sama seperti aturan di mode demo.

## Temuan di UI yang ada

- Daftar kloter berasal dari `sobatnira.lots`. Tab memakai `status` `open` / `closed`.
- Detail kloter punya tab Tebu masuk dan Penggilingan. Tombol Verifikasi di sana hanya tampil di mode demo (`kloter_process_page.dart`, kondisi `connected`).
- Aturan status di demo: tervalidasi bila tebu masuk, penggilingan, dan semua batch sudah diverifikasi.

## Keputusan

- **Kloter dibuat saat KIRIM nota penerimaan.** Isinya `sobatnira.lots` dengan kode kloter, pemasok, dan waktu masuk.
  - Stok tebu (`intake_records`) tetap baru tercatat saat admin memverifikasi tebu masuk, supaya data yang belum diperiksa tidak masuk laporan.
- **Pemasok dicocokkan dengan daftar pemasok.** Bila belum ada, pemasok baru dibuat dari nama di nota, karena lot wajib punya pemasok.
- **Verifikasi memakai halaman pengesahan nota yang sudah ada** (`ReviewDetailPage`), dibuka dari tombol Verifikasi di detail kloter.
  - Satu-satunya perubahan Dart: tombol Verifikasi tampil juga di mode tersambung bila ada nota yang menunggu, dan membuka halaman itu.
  - Pemetaan `connectedLot` ikut membaca nota yang menunggu, supaya foto nota tampil sebelum disahkan.
  - Tidak ada layar atau widget baru.
- **Status `closed` (Tuntas):** tebu masuk sah, penggilingan sah, tidak ada batch draf, dan tidak ada nota menunggu yang menyebut kloter itu.
  - Kloter yang sudah ditutup lewat `lot_closures` tetap dianggap Tuntas.
- **Batch tidak dibuat otomatis dari nota produksi.**
  - Batch resmi butuh volume nira dan harga grade yang tidak ada di nota, dan aturan API mewajibkan penggilingan sah lebih dulu.
  - Baris nota produksi tampil di tab Penggilingan sebelum disahkan.

## Tugas

1. **API: buat lot saat KIRIM.**
   - Tambah `ensureKloterLot` di `kloter-code.ts`, dipanggil setelah `assignKloterCode`. Fungsinya idempoten.
   - Tes unit memakai DB tiruan.
2. **API: daftar dan detail lot.**
   - Tambah `pendingIntake` / `pendingMilling` berisi `{taskId, documentId, revisionId}` dari nota menunggu.
   - Ubah aturan `status` dan filter `open` / `closed` sesuai keputusan di atas.
3. **App.**
   - `connectedLot` membaca `pendingIntake` / `pendingMilling`.
   - `KloterProcessPage` menampilkan tombol Verifikasi yang sudah ada dalam mode tersambung bila ada nota menunggu, dan membukanya ke `ReviewDetailPage`.
   - Setelah kembali, detail kloter dimuat ulang.
4. **Verifikasi.**
   - `npm test`, `flutter analyze`, `flutter test`.
   - Deploy, lalu backfill lot untuk kloter RFN-171126-1A yang sudah di-KIRIM.
   - Cek di web.
