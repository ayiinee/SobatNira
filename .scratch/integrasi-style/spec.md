# Integrasi pembaruan dengan style terpilih

Baseline: branch-backup-main4 / f9b59ca.
Sumber: feat/kloter-production-review / c1ce39b.
Branch kerja: feat/integrasi-update-style-terjaga.

## Keputusan pengguna

1. Pertahankan font; Inter dan token tipografi dasar tidak diganti. Judul header bersama tetap 18.
2. Pertahankan chevron kembali tanpa bingkai; tidak memakai IconButton.outlined, termasuk header Pengaturan (ikon terang mengikuti latar gradasi).
3. Izinkan header Pengaturan gradasi.
4. Izinkan susunan dan warna menu Pengaturan baru.
5. Izinkan tombol Keluar merah dan dialog konfirmasi.
6. Izinkan notifikasi dan banner kuota Beranda.
7. Kartu Kloter tinjauan tetap emas, teks putih dan badge gelap transparan.
8. Badge memakai ikon schedule/check/neutral dari sumber; warna status lama dipertahankan pada kartu yang sudah ada. State baru mengikuti konteks permukaan.
9. Pertahankan style detail Kloter: heading ID dan fakta memakai ukuran/padding baseline, panel tanpa bayangan, daftar batch tanpa bingkai luar tambahan. Status terbaru dan riwayat tetap berfungsi.
10. Izinkan perubahan laporan (periode, coverage, ekspor dan kedaluwarsa).

## Implementasi

Branch sumber dibawa secara fast-forward pada branch kerja terpisah. Baseline tidak dipindahkan. Semua perubahan sumber, termasuk API/AI dan aplikasi superadmin terpisah, tersedia pada branch integrasi. Tidak ada deploy, perubahan database production, maupun perubahan layanan remote.

Dua migrasi sumber memakai ordinal 052. Registry mematok kedua nama lengkap dan checksum normalized LF; isi/nama SQL tidak diubah. Tes melindungi kedua identitas dari perubahan atau penghapusan.

## Verifikasi

- Flutter: 253 lulus, 5 dilewati pada suite penuh.
- API: 337 lulus, 94 dilewati; tidak ada kegagalan pada suite penuh.
- Flutter analyze: 145 info deprecated_member_use dari SDK Flutter lokal baru; tidak ada error/warning. SDK merekomendasikan migrasi material.dart; migrasi tersebut tidak dilakukan dalam pekerjaan style.
- AI standar locked: 82 tes, 26 dilewati, 1 error karena cv2 tidak terpasang.
- AI dengan OpenCV sementara: 97 tes; 23 error dan 1 gagal pada jalur OCR/research sumber (antara lain bentuk keluaran HoughLinesP, psutil tidak terpasang dan fixture research). AI tidak dinyatakan lolos.
- Uji Flutter/API/database sintetis lulus: master produksi, laporan resmi dan pagination/filter/mutasi Kloter melalui NestJS dan PostgreSQL sementara.
- Preview connected aktif di http://127.0.0.1:8086 (HTTP 200), karena 8080 sudah digunakan. Login/backend remote belum diverifikasi secara manual.

## Batas verifikasi

Daftar ini merupakan hasil audit kode dan tes widget; bukan perbandingan screenshot seluruh halaman. Mode connected memakai konfigurasi yang sudah ada; pembaruan backend lokal tidak berarti backend remote telah terdeploy. Kegagalan AI sumber perlu penanganan tersendiri sebelum menyatakan seluruh branch siap produksi.

## Penyesuaian Kloter berikutnya
Judul halaman Kloter dihapus. Judul dan nilai kartu batch kuning menjadi putih, label dan badge tetap memakai warna sebelumnya. Heading ringkas mengikuti susunan gambar acuan: kode/status di atas, pemasok/tanggal di bawah pemisah; hijau dipertahankan. Isi Ringkasan kloter memakai label 12 dan nilai 14 dengan padding vertikal lebih kecil. Preview connected tetap port 8086.

Penyesuaian badge berikutnya: label Nira batch/Hasil fisik pada kartu batch kuning ikut putih; badge pending di kartu memakai latar gelap transparan dan teks/ikon putih seperti tervalidasi. Badge jumlah pending di luar kartu tetap krem dengan foreground niraOchre #B97105. Tes status/detail Kloter: 25 lulus.
