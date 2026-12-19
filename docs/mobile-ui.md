# Penyelarasan tampilan mobile

Penyelarasan ini mencakup Beranda, Kloter, detail kloter/batch, Laporan, Pengaturan, serta tema komponen pada Pekerjaan dan Detail Nota. Adapter mempertahankan kompatibilitas baca API batch lama tanpa menambahkan aksi tulis yang tidak didukung backend.

## Acuan demo dan sumber data

Acuan visual adalah `feat/repair-connected-ui`, commit desain `e44730a` milik Putu Alvin. Perbaikan integrasi pada `59d9ba3` serta pembacaan detail batch API lama dari `97f044d` tetap dipertahankan. Kartu kloter menampilkan badge status di samping ID, kemudian pemasok, berat dan tanggal; kartu batch menampilkan judul serta badge di atas nira dan hasil fisik. Warna, ilustrasi, dan tombol pembatalan validasi berwarna merah mengikuti desain tersebut. Pada layar sempit atau teks besar, teks dapat membungkus. Status juga tersedia melalui semantik aksesibilitas.

Nota yang sudah terhubung dapat ditinjau dari kartu kloter dan detail kloter atau batch. Nota penerimaan yang sudah mendapatkan kode kloter tetapi belum dibukukan tampil pada kelompok Kloter menunggu validasi. Status nota mencakup menunggu validasi, dikembalikan, perlu tinjauan manual, dan tervalidasi. Pengaturan → Pekerjaan menampilkan nota yang belum terbaca jelas atau belum terhubung. Panel Tinjau/Tuntas menampilkan maksimal lima kloter berdasarkan tanggal masuk hari ini. Tombol Lihat selengkapnya muncul ketika masih ada kloter pada tanggal dan status tersebut. Panel menampilkan keterangan saat kosong, tanpa menampilkan keterangan kosong selama status pemuatan atau kegagalan masih aktif.

Label status batch dan kloter memakai bentuk persegi bersudut 4 dengan latar solid: emas gelap untuk **Perlu ditinjau** dengan ikon jam terisi, hijau untuk **Tervalidasi** dengan ikon centang terisi. Ikon dan teks label berwarna putih pada kartu daftar. Pada header dan ringkasan berbidang hijau, label memakai hijau gelap dengan ikon dan teks putih, sama seperti label pada kartu kloter hijau. Teks status dan ikon jam/centang tetap mengikuti status datanya. Judul **Batch kloter** tampil tanpa label ringkasan jumlah/status batch. Indikator pemuatan memakai animasi tebu terisi dari `NiraLoading`, dengan ukuran ringkas untuk tombol.

Grafik Grade menggunakan seluruh kode dari data backend untuk legenda, batang bertumpuk, dan detail interaktif. Grafik Margin memakai skala ribuan rupiah: nilai nonnol di bawah Rp1.000 tetap ditulis sebagai pecahan, misalnya Rp500 menjadi `0,500`. Format nominal resmi pada kartu, tabel dan PDF tetap berasal dari string API.

Demo dan Supabase memakai urutan field proses, ringkasan batch, tab Masak, serta tabel Grade yang sama melalui `detail_fields.dart`. Adapter hanya mengisi nilai yang tersedia dari API. Jam turun, bagian kloter, operator, takaran bahan, atau harga grade yang belum dikirim API ditampilkan sebagai `—`; angka demo tidak digunakan sebagai pengganti data backend. Margin kloter berasal dari snapshot laporan, dan volume batch dikonversi tepat dari mL ke L tanpa pembulatan tambahan.

Detail Batch menampilkan identitas batch, kloter asal, dan status di atas ketiga tab pada bidang hijau pekat. Ringkasan mendahulukan nira yang dimasak, hasil timbang, dan nilai produksi. Panel harga menampilkan berat dan harga per kg untuk grade yang tercatat, dengan tautan ke rincian Grade. Judul panel membedakan draf dari hasil sah. Selama koreksi, Ringkasan menampilkan hasil sah terakhir dan tab Grade menampilkan angka usulan serta aksi sesuai hak akses. Tab Masak mengelompokkan waktu, asal nira dan tebu, serta bahan tambahan. Tabel Grade menyejajarkan angka dengan header satuannya dan beralih ke baris berlabel ketika ruang terbatas atau teks diperbesar. Ikon pensil menandai baris yang bisa diketuk untuk mengedit. Nilai produksi ditonjolkan dalam satu baris hijau dengan nominal kuning.

Bagian **Batch kloter** menampilkan dan membuka batch yang sudah tercatat. Jalur tambah batch manual melalui Flutter dihapus. Pencatatan asal batch mengikuti baris **Nota Produksi**. Pengesahan nota saat ini membukukan penggilingan dan saldo nira. Pembentukan draf batch otomatis dari nota masih perlu diimplementasikan.

Di tab Tebu masuk dan Penggilingan, ringkasan dan status tampil sebelum rincian. Tautan di ringkasan memindahkan gulir dan fokus ke bagian foto. Pada Detail Batch, Ringkasan dan Masak mengarah ke foto nota yang sama. Mode terhubung memakai revisi sumber batch jika tersedia. Jika batch tidak memiliki revisi sumber, foto penggilingan ditampilkan dengan labelnya sendiri saat tersedia. Pratinjau memakai rasio 2,4:1. Foto kosong atau gagal dimuat memakai panel ringkas dengan akses ke Pekerjaan, serta aksi coba lagi saat pemuatan gagal. Foto contoh digunakan dalam demo. Biaya, reservasi dan pengesahan memakai endpoint serta otorisasi resmi. Pada batch sah, badge di header menunjukkan status dan area bawah menampilkan aksi yang diizinkan. Notifikasi hasil validasi tampil di area identitas batch agar tombol kembali tetap dapat dijangkau. Dialog konfirmasi batch memakai sudut 16 dan menghormati pengaturan kurangi gerakan.

Detail Kloter menyediakan pintasan **Riwayat perubahan kloter**. Panel **Stok tebu tersisa** dihapus dari detail beserta permintaan datanya. Tampilan stok gula per kloter dan panel stok nira beserta transfer serta penutupan dikeluarkan dari alur ini. Detail Batch tetap menyediakan reservasi nira dan laporan nilai produksi. Pintasan asal hasil dan riwayat rework dikeluarkan dari Detail Batch.

## Tipografi

Font tetap Inter. Ukuran dipusatkan di `NiraType` dalam `apps/mobile/lib/sobatnira_ui.dart`.

| Ukuran | Penggunaan |
| --- | --- |
| 12 | Tanggal, keterangan pendukung, label metrik, badge dan label navigasi |
| 14 | Isi utama, data tabel, label form, tombol dan tab |
| 16 | Judul bagian, judul kartu dan identitas pada daftar |
| 20 | Judul halaman, identitas detail dan angka pada panel metrik sempit |
| 24 | Angka kartu ringkasan |
| 32 | Angka utama Keuntungan di Beranda |

Tinggi baris isi adalah 1,4 dan teks berukuran 20 ke atas adalah 1,2. Teks isi memakai regular; label dan judul bagian memakai medium/semibold; judul serta angka utama memakai bold sesuai kebutuhan penekanan. Komponen Material pada Pekerjaan mendapat ukuran dari `niraTheme()` yang sama.

## Tata letak

- `NiraSpace`: 4, 8, 12, 16, dan 24. Jarak kecil untuk label/nilai; jarak besar untuk pergantian bagian.
- Margin horizontal halaman mengikuti lebar area aman, mulai dari 16 hingga 30. Padding kartu/form umumnya 12–16. Radius kartu dan input umumnya 8. Navigasi bawah tetap berbentuk pil.
- Pengaturan langsung menampilkan daftar menu tanpa header hijau atau kartu terpisah di atas. Identitas pabrik berada di kelompok Pabrik & tim. Menu dikelompokkan dalam Operasional produksi, Pabrik & tim, Akun & notifikasi, dan Penyimpanan data sesuai peran, mode, dan dukungan API. Setiap kategori memakai judul tebal dan satu kartu putih dengan pemisah baris serta bayangan tipis. Latar halaman putih menyatu, tanpa celah abu kehijauan antarbagian. Navigasi bawah Pengaturan berlatar putih. Keluar berada di bawah daftar saat ada sesi dan meminta konfirmasi.
- Halaman turunan Pengaturan memakai header polos seperti Detail kloter: judul hijau tua pada latar terang, tanpa bidang hijau atau deskripsi kecil. Tombol Kembali tetap di kiri, tanpa lingkaran hover atau bayangan.
- Kartu akses Identitas pabrik di Pengaturan memakai ikon dan judul menu tanpa nama pabrik. Halaman Identitas pabrik langsung menampilkan Data pabrik tanpa kartu nama pabrik serta tanpa keterangan kecil pada baris Tenant dan Peran Anda. Ikon menyatu dengan latar putih panel, dan judul baris sejajar di tengah secara vertikal. Teks dapat membungkus mengikuti lebar layar dan ukuran teks sistem.
- Halaman Pekerjaan langsung menampilkan filter tanpa tulisan nama pabrik di atasnya. Filter nota membuka dan menutup dengan transisi singkat serta menghormati pengaturan kurangi gerakan.
- Ringkasan kloter memakai daftar polos dengan garis pemisah tipis seperti tabel Laporan, tanpa bingkai luar maupun ikon bulat. Judul 16, label/nilai 14 regular, tinggi minimum baris 40, padding vertikal 6, dan nilai rata kanan. Pembuka proses berupa baris teks dengan panah kanan, tanpa tombol berwarna atau bingkai tambahan. Tab pada detail proses dan batch memenuhi lebar halaman agar area hover dan sentuh tidak menyisakan celah di sisi kiri/kanan.
- Kartu Produksi per kloter pada Rekap produksi menampilkan nama pemasok di kiri dan tanggal di kanan pada baris yang sama di bawah ID kloter. Teks dapat membungkus pada layar sempit atau ukuran teks besar.
- Kartu identitas Detail kloter tetap hijau untuk semua status, sementara kartu daftar tetap mengikuti warna status. Status ditulis pada label dengan ikon jam atau centang.
- Kelompok tanggal pada daftar kloter membuka ke bawah secara bertahap, dengan kartu muncul berurutan selama sekitar 420–720 ms sesuai jumlah kartu. Saat ditutup, kartu tetap terlihat selama transisi 360 ms agar tidak meloncat. Tab daftar kloter, Tebu masuk/Penggilingan, serta Detail batch mendukung geser kiri/kanan dan transisi horizontal. Animasi mengikuti preferensi kurangi gerakan.
- Metrik proses dan rincian penerimaan/penggilingan menyatu di bawah satu judul Ringkasan proses, tanpa judul detail terpisah atau pintasan Status foto nota. Daftar polos memakai garis pemisah tipis seperti tabel Rendemen di Laporan. Judul 16, label/nilai 14 regular, nilai rata kanan, tinggi minimum baris baca 40 dan padding vertikal 6. Baris demo yang bisa diedit tetap memiliki target sentuh minimum 48. Tidak ada kartu hijau, ilustrasi, ikon metrik, atau bingkai luar. Bagian foto tidak menampilkan teks Foto belum tersedia; pintasan Pekerjaan memakai satu bingkai dan panah agar jelas bisa ditekan, tanpa pembungkus hijau muda. Kegagalan memuat foto tetap menampilkan pesan dan tombol coba lagi.
- Semua grafik di tab Laporan memakai rentang Senin–Minggu. Panah atau geseran pada label rentang memindahkan tujuh hari sekaligus. Kalender menyorot satu minggu penuh saat tanggal dipilih dan menerapkannya lewat tombol Terapkan minggu. Warna dan tipografi mengikuti kalender aplikasi, tanpa preset harian/bulanan atau catatan AI.
- Kartu ringkasan Laporan laba dan Rekap produksi menempatkan nama pabrik di kiri dan tanggal di kanan, mengikuti posisi rincian pada header Detail kloter. Saat teks diperbesar, bagian tanggal dapat turun ke baris berikutnya dan tetap rata kanan. Keterangan margin kloter terbuka yang masih sementara dihapus dari kartu ringkasan Laporan laba.
- Rekap produksi langsung menampilkan Produksi per kloter setelah tombol ekspor, tanpa panel Ringkasan produksi. Kartu biaya tidak menampilkan keterangan jumlah kloter dengan perhitungan biaya.
- WhatsApp saya memakai header hijau dan panel yang sama dengan Pengaturan. Panel pertama menampilkan nomor tersambung beserta pabrik aktif atau formulir penyambungan. Pilihan kabar dan jam tenang memakai panel terpisah, dengan aksi Putuskan di bawah daftar.
- Daftar master, operator, pengguna, dan antrean nota memakai satu panel per kelompok dengan pemisah antarbaris. Status aktif dan status peninjauan ditulis sebagai teks pada penanda berwarna lembut. Form identitas, harga per grade, dan biaya per kloter dikelompokkan sesuai tugas. Rincian teknis seperti pemetaan OCR, riwayat operator, dan koreksi biaya tetap dapat dibuka di bagian yang relevan.
- Header detail tidak mendapat margin ganda ketika berada di dalam daftar yang sudah memiliki padding.
- Kartu identitas Detail kloter memakai padding horizontal 16 dan vertikal 12, judul 18, nilai rincian 14, label rincian 12, dan jarak antarbagian 8. Jarak ke Ringkasan kloter 12. Kolom tanggal mendapat ruang lebih besar daripada pemasok. Header pada tab proses tetap ringkas. Kartu total Rekap produksi memakai jarak vertikal 8 dan tinggi baris teks lebih rapat, tanpa label status, supaya proporsinya mendekati kartu identitas kloter.
- Detail Kloter, Batch, dan halaman turunan Pengaturan memakai header polos dengan judul hijau tua dan tombol kembali tanpa bayangan hover. Menu Akses support tetap tersedia bagi owner pada mode terhubung.
- Area konten halaman utama berakhir sebelum navigasi bawah agar item terakhir bisa digulir dan disentuh.
- Input dan tombol mengikuti tema bersama. Baris edit data minimal setinggi 48; tinggi baris tabel dapat bertambah mengikuti isinya.

## Kartu dan ilustrasi

Overlay kartu ringkasan Beranda tetap 80 × 80 dengan posisi yang sama. Gambar tebu kartu kloter menjadi 120 × 73; kartu batch memakai 104 × 63. Keduanya ditempatkan di kanan bawah dengan clipping. Opacity ilustrasi mengikuti komponen bersama `KloterCaneOverlay` (0,77 untuk tinjauan dan 0,50 untuk tuntas). Teks kartu kloter tinjauan tetap putih di atas warna emas, sesuai arahan tampilan.

Saat teks diperbesar, kartu ringkasan dapat disusun vertikal, empat aksi Beranda berubah menjadi dua kolom, tanggal kloter berpindah ke bawah ID, dan informasi batch berpindah ke bawah judul. Kartu batch hanya menampilkan nira batch dan hasil fisik; baris bagian dari kloter dihapus dari ringkasan kartu. Panel metrik menambah baris berdasarkan lebar tersedia dan pembesaran teks.

## Angka panjang dan kestabilan kartu

Pada lebar layar dan pembesaran teks yang sama, perubahan jumlah digit tidak mengubah tinggi kartu ringkasan maupun panel metrik. Pasangan kartu memakai ruang label yang sama. Tinggi tetap menyesuaikan pembesaran teks untuk aksesibilitas; pada layar sempit pasangan kartu dapat disusun vertikal.

`NiraValue` menampilkan angka dalam satu baris tanpa mengecilkan font. Angka ringkasan hanya disingkat bila nilai lengkap tidak muat, menggunakan ribu/juta/miliar/triliun, lalu bentuk pendek atau notasi ilmiah jika ruang masih terbatas. Pemendekan ini perkiraan untuk presentasi, bukan nilai perhitungan. Ketuk angka yang dipendekkan untuk membuka nilai lengkap yang dapat disalin. Tooltip dan semantik aksesibilitas juga memakai nilai lengkap.

Field proses, harga per grade, rincian biaya, serta baris ekspor mempertahankan string lengkap. Jika terlalu panjang, angka dapat digeser mendatar dan dibuka dalam dialog. Ketukan pada field demo yang dapat diedit tetap membuka editor. Angka lengkap dari API, snapshot perhitungan, serta data PDF tidak diubah oleh formatter tampilan; pemendekan menggunakan operasi string agar digit di atas batas integer JavaScript tetap tersimpan utuh.

Grafik membatasi label ke ruang sumbu atau slot batang dan menyingkat tick besar. Grafik produksi mengurangi kepadatan label tanggal pada periode panjang. Detail sentuhan berada di bawah plot agar tidak terpotong; margin yang dipilih menampilkan nominal rupiah lengkap. Plot mengikuti pembesaran teks. Rekap batch yang lebar tetap memakai tabel dengan scroll horizontal.

## Verifikasi

- Tes kestabilan ukuran menggunakan Inter asli pada lebar 320, 360, dan 430, dengan teks 100%, 150%, dan 200%. Nilai meliputi nol, jutaan, triliunan, angka negatif, pecahan panjang, serta digit di atas batas integer JavaScript. Tes dialog memeriksa string lengkap yang dapat disalin, dan field edit tetap membuka editor.
- Regresi halaman mencakup Beranda, Produksi/Margin, tiga detail laporan, dua ekspor (termasuk rekap dibuka), detail kloter, dua tab proses, serta tiga tab batch: 14 alur pada dua lebar dan dua skala teks. Tes canvas memeriksa label grafik tidak melewati batas plot.
- Audit render memakai 60 skenario komponen dan 18 tampilan Beranda/Laporan, dengan Inter asli. Pada layar 430 dan teks 100%, kartu produksi tetap 82 px dan kartu nominal tetap 77 px untuk seluruh panjang angka yang diuji. Pemeriksaan ini memakai renderer tes Flutter, bukan perangkat Android.
- Acuan desain awal telah dibandingkan pada 20 skenario dengan `e44730a`. Penyesuaian angka panjang sengaja mengubah format ringkasan, ukuran ruang label grafik, dan letak detail interaktif.
- `flutter analyze --no-pub` tidak menemukan masalah.
- Integrasi laporan Flutter → NestJS → PostgreSQL lulus menggunakan fixture sintetis dalam transaksi yang di-rollback setelah tes.

Ukuran ini menjadi dasar bersama. Penyesuaian berikutnya sebaiknya mengikuti fungsi teks/komponen, bukan menambahkan ukuran pecahan untuk tiap halaman.

Mode demo langsung membuka Beranda dengan fixture. Mode terhubung menampilkan splash sekitar dua detik, lalu panel login naik otomatis tanpa tombol Batalkan. Panel tetap terbuka sampai proses masuk selesai. Setelah masuk, aplikasi memeriksa akses pabrik dan membuka Beranda dengan navigasi **Beranda**, **Kloter**, **Laporan**, dan **Pengaturan**. Gunakan pemilih pabrik di profil Beranda ketika akun memiliki beberapa pabrik. Saat keluar dari Pengaturan atau ketika sesi berakhir, aplikasi kembali ke form masuk.

Dalam mode terhubung, buka **Kloter** dan pilih nota atau kloter yang perlu ditinjau untuk memeriksa foto, bukti, dan revisi nota pada pabrik aktif. Nota yang belum bisa terhubung dapat diperiksa di **Pengaturan → Pekerjaan**. Setelah validasi, kembali ke Beranda untuk melihat kartu kloter dan Rekap Produksi yang sudah dimuat ulang. Rekap mengunduh penerimaan dan penggilingan yang disahkan. Laba, biaya, gula final, grade, dan batch resmi memakai status **Belum tersedia** sampai sumber datanya tersedia.
