# Pengesahan Nota di Tab Kloter

**Acuan:** arahan tim 2026-12-19 dan Blueprint OCR. Pengesahan nota dan validasi kloter adalah proses yang sama, dan admin melakukannya dari halaman Kloter, bukan dari menu Pekerjaan.

## Alur yang benar

1. Operator mengirim nota penerimaan, lalu KIRIM. ID kloter dibuat, dan kloter **langsung muncul** di Kloter → Perlu Ditinjau dengan batch kosong.
2. Operator mengirim nota produksi yang nota tempelnya cocok, lalu KIRIM. Batch kloter itu langsung terisi dari nota produksi.
3. Admin membuka kloter di Perlu Ditinjau, memeriksa isinya, lalu mengesahkan notanya.
4. Setelah semua nota kloter sah, kloter pindah ke **Tuntas**.

## Keputusan

- **Tuntas = semua nota kloter sudah sah** (pilihan tim). Status penutupan kloter tidak lagi menentukan tab.
  - Nilai `status` pada API daftar kloter tetap `open` / `closed`, supaya kontrak app tidak berubah.
  - Artinya berubah: `open` = masih ada nota yang belum sah.
- **Stok dan kloter resmi tetap baru tercatat saat admin mengesahkan.**
  - Sebelum disahkan, kloter tampil sebagai kartu "menunggu pengesahan" dari data nota.
  - Pertimbangan: memposting stok saat operator KIRIM akan memasukkan data yang belum diperiksa ke laporan.
- **Validasi memakai halaman tinjau nota yang sudah ada** (`ReviewDetailPage`), dibuka dari halaman Kloter.
  - Aturan validasinya (pemilihan kloter, nira) sudah lengkap di sana. Aturan itu tidak diduplikasi.
- Nota yang kloternya belum dikenali (nota tempel tanpa nota penerimaan, atau gagal OCR) tetap muncul di Perlu Ditinjau sebagai kartu tanpa ID kloter, supaya tidak ada nota yang tersembunyi.
- Menu Pengaturan → Pekerjaan tetap ada sebagai riwayat. Menu itu bukan lagi jalur utama.

## Tugas

1. **API: endpoint baru `GET api/v1/mobile/kloter-reviews?factory_id=`.**
   - Tempat: `review.ts` dan `ocr-documents.module.ts`.
   - Mengembalikan kloter yang menunggu pengesahan, dikelompokkan per ID kloter. Setiap kloter berisi:
     - data nota penerimaan;
     - batch dari nota produksi yang belum sah;
     - daftar nota beserta `task_id`.
   - Pengelompokan ditulis sebagai fungsi murni `groupKloterReviews` dengan tes unit.
2. **API: status daftar kloter.**
   - Di `lots.repository.ts`, `open` / `closed` dihitung dari ada-tidaknya nota belum sah yang menyebut ID kloter itu.
   - Sumbernya nota penerimaan lewat `kloter_codes`, atau nota produksi lewat label kloter.
3. **App.**
   - Kloter → Perlu Ditinjau dan Beranda → Tinjau menampilkan kartu kloter yang menunggu pengesahan. Badge-nya menghitung kartu itu.
   - Ketuk kartu → halaman Tinjau Kloter: data penerimaan, batch, dan tombol **Sahkan** per nota (membuka `ReviewDetailPage`).
   - Setelah kembali dari halaman itu, daftar dimuat ulang.
   - Tab Semua menampilkan kartu tinjau dan kloter Tuntas.
4. **Verifikasi.**
   - `npm test`, `flutter analyze`, `flutter test`.
   - Deploy ke API dan web staging.
   - Cek di browser sebagai admin: RFN-171126-1A muncul di Perlu Ditinjau, bisa disahkan, lalu pindah ke Tuntas.
