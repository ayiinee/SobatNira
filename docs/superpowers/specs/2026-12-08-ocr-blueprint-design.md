# Alur OCR sesuai Blueprint: dari nota penerimaan sampai halaman produksi

Tanggal: 8 Desember 2026. Acuan utama: Blueprint OCR dari Farel. Farel memberi izin memilih keputusan yang belum didefinisikan. Disetujui Farel pada 8 Desember 2026, dengan tiga jawaban yang sudah dimasukkan: ISI dalam kg, angka di kanan atas nota penerimaan diabaikan, dan nota tempel format lama tidak dipakai lagi. Nama, kode, dan angka di sini sintetis; bukti dari foto asli disimpan di luar Git.

## Maksud

Operator cukup memfoto kertas yang memang dipakai di pabrik. Sistem mengenali tebu mana yang dimasak lewat nota tempel, mencatat hanya yang baru, dan bertanya hanya bila benar-benar ragu. Kertas tidak perlu diberi kolom tambahan demi sistem.

## Keadaan sekarang

- Nota sintetis memuat `KODE KLOTER`, `JAM MASUK`, dan `OPERATOR` yang tidak terbaca dari nota asli sebagai data sistem. Nota produksi sintetis pendek dan berisi kode, sedangkan yang asli satu halaman penuh berisi nota tempel.
- Uji lokal tiga foto (PaddleOCR di CPU, tanpa Gemini):

| Foto | Waktu | Hasil |
| --- | --- | --- |
| Nota penerimaan | 56 dtk | Enam kolom terbaca. Satu huruf nama pengirim salah tetapi dianggap yakin. Kolom operator memicu pertanyaan yang tidak perlu. |
| Templat produksi baru, satu kloter (diperbesar 2×) | 116 dtk | Teks hampir sempurna, tetapi satu kloter pecah menjadi empat blok. Isi nota tempel, TGL, SIF, CHEF, dan TAMBAH hilang. |
| Halaman produksi terisi (diperbesar 2×) | 165 dtk | 233 potongan teks ditemukan, tetapi parser tidak menghasilkan nota sama sekali. |

Penyebab utama adalah pembacaan struktur halaman. Salah baca tulisan tangan menjadi penyebab kedua.

## Tujuan

- Foto nota penerimaan menjadi kloter dengan ID unik, jam masuk, dan operator tanpa operator menulis ketiganya.
- Foto halaman produksi dikenali dari nota tempel. Setiap baris masuk ke kloter yang benar.
- Halaman yang sama boleh difoto berkali-kali. Kloter dan baris yang sudah ada dikenali, yang baru ditambahkan.
- Balasan WhatsApp berbeda untuk data yang benar, benar bersyarat, meragukan, dan sudah tercatat.

## Bukan tujuan

- Mengubah tampilan aplikasi. Blueprint menyatakan antarmuka mobile sudah benar; hanya sumber datanya yang berubah.
- Membukukan stok dari WhatsApp. Stok resmi tetap dibukukan saat admin mengesahkan.
- Menghitung rendemen atau potongan dari angka kecil di halaman. Artinya belum dikonfirmasi mitra.

## Anti-tujuan

- Baris menempel ke kloter yang salah tanpa diketahui siapa pun. Bila ragu, sistem bertanya.
- Operator dihujani pertanyaan tentang kolom yang tidak memengaruhi pencatatan.

## Batasan

- Kontrak tetap `schema_version` 1.0.0. Semua kolom baru opsional, sehingga nota lama tetap sah.
- Batas layanan OCR 240 detik per foto.
- Zona waktu pabrik `Asia/Jakarta`.
- Migrasi hanya dijalankan pada proyek Supabase demo. Proyek bersama tim tidak disentuh.
- Sistem tetap bekerja tanpa Gemini.

## Pendekatan

1. **PaddleOCR dan parser aturan saja.** Murah dan tanpa kirim data keluar, tetapi tulisan tangan yang salah baca hanya bisa ditanyakan ke operator.
2. **Model visi membaca seluruh halaman.** Tulisan tangan lebih baik, tetapi letak baris tidak terbukti, hasil bisa dikarang dengan rapi, dan alur berhenti bila layanan mati.
3. **Gabungan (pilihan saya).** Garis tabel dan PaddleOCR menentukan struktur serta bacaan dasar. Model visi membaca ulang per bagian kloter sebagai bacaan kedua. Bacaan yang sama dianggap yakin; yang berbeda ditandai atau ditanyakan. Tanpa model visi, alurnya sama dengan pertanyaan lebih banyak.

## Desain

### 1. Nota penerimaan

- Kolom yang dibaca: TANGGAL, PENGIRIM, NO. KENDARAAN, BRIX, BERAT BERSIH, JENIS TEBU. Tanda tangan operator tidak dibaca.
- Nama pengirim dicocokkan dengan daftar pemasok. Bila tepat satu pemasok berbeda paling banyak dua huruf dan paling banyak 25% panjang nama, nama resminya dipakai dan bacaan asli ditampilkan di ringkasan. Bila tidak ada yang dekat, nama terbaca dipakai dan ditandai pengirim baru.
- Saat operator mengetik **KIRIM**, sistem membuat ID kloter, jam masuk, dan operator pencatat dalam satu transaksi. Pengiriman ulang setelah dikembalikan admin memakai ID dan jam yang sama.
- **Jam masuk** = waktu KIRIM. Bila tanggal nota bukan hari ini, jam masuk = tanggal nota dengan jam KIRIM dan ditandai perkiraan; admin dapat mengubahnya. Tanpa aturan ini, nota yang terlambat dikirim akan tercatat masuk setelah tebunya digiling.
- Tanggal nota setelah hari ini ditanyakan kembali.

### 2. ID kloter

Bentuk: `MKM-260926-1A`.

| Bagian | Arti |
| --- | --- |
| `MKM` | Tiga konsonan pertama nama pengirim tanpa sapaan (Pak, P., Bu, H., Kebun, UD, CV). Bila kurang dari tiga, pakai huruf pertama namanya, lalu `X`. |
| `260926` | Tanggal nota penerimaan, DDMMYY. |
| `1` | Kiriman ke berapa dari pengirim itu pada tanggal itu. |
| `A` | Pembeda pengirim yang tiga hurufnya sama: pengirim pertama `A`, berikutnya `B`. |

Arti `1A` adalah definisi saya; blueprint hanya memberi contohnya. ID tidak berubah setelah dibuat, walau nama atau tanggal dikoreksi, karena mungkin sudah dicatat operator. Keunikan dijaga database per pabrik dan diperiksa terhadap kode kloter lama. Kode lama tidak diubah.

### 3. Nota tempel dan pencocokan

Balasan setelah KIRIM memberi isi yang perlu disalin ke nota tempel. ID tidak wajib ditulis.

Setiap nota tempel dinilai terhadap nota penerimaan pabrik itu dalam 30 hari sebelum tanggal produksi:

| Bukti | Nilai |
| --- | --- |
| Tanggal sama | 3 |
| Berat bersih sama; beda satu angka | 3; 1 |
| Pengirim sama; hampir sama | 2; 1 |
| Jenis tebu sama | 1 |
| Brix sama (selisih ≤ 0,05) | 1 |

| Keadaan | Syarat | Tindakan |
| --- | --- | --- |
| Yakin | Nilai ≥ 7 dan unggul ≥ 2 dari calon kedua | Kloter terisi otomatis |
| Ragu | Nilai ≥ 4, tidak memenuhi syarat yakin | Operator memilih dari paling banyak tiga calon |
| Nota belum dikirim | Calon terbaik belum di-KIRIM operator | Diminta menyelesaikan nota penerimaannya |
| Tidak ada | Nilai < 4 | Diminta mengirim nota penerimaan, atau menjawab dengan ID |

Hanya nota tempel format baru yang didukung. Tulisan bebas format lama dianggap tidak cocok dan ditanyakan.

ID hasil pencocokan disimpan pada `cane_label` blok. Penggilingan, batch, dan laporan sudah memakai kolom itu sebagai identitas, sehingga tidak perlu jalur kedua.

### 4. Halaman produksi

- Halaman terdiri atas enam bagian kloter, masing-masing lima baris. Batas bagian adalah garis yang melintasi kolom TEBU.
- TGL, SIF, dan CHEF milik bagian, bukan halaman.
- Setiap bagian dan baris menyimpan nomor urut cetaknya. Nomor ini menjadi bukti bahwa dua foto menunjukkan baris yang sama.
- Bagian tanpa tulisan diabaikan.
- `45 + 70` pada ISI disimpan sebagai total 115 dan bagian sisa kloter sebelumnya 45. TAMBAH disimpan apa adanya. Kolom tanpa judul menjadi grade bila isinya kode grade; selain itu disimpan sebagai teks mentah.
- Tanggal tanpa tahun dan tahun dua angka dilengkapi dari tanggal pengiriman foto. Jam yang mundur lebih dari 12 jam dari baris sebelumnya dianggap hari berikutnya.

### 5. Foto halaman yang sama

1. Cocokkan nota tempel.
2. Cari halaman yang memuat salah satu ID itu.
3. Tepat satu halaman cocok, barisnya tidak bertentangan, dan fotonya lebih baru: foto menjadi revisi halaman itu tanpa pertanyaan.
4. Tidak ada isi baru pada halaman yang sudah di-KIRIM: antrean admin tidak diganggu dan operator diberi tahu datanya sudah tercatat.
5. Lebih dari satu halaman cocok, atau isi bertentangan: tanyakan seperti sekarang (BARU atau balas ringkasan lama).

Bagian baru dengan nota tempel yang belum jelas tidak menahan bagian lain. Nilai kosong pada foto baru tidak menghapus nilai lama.

### 6. Pengesahan admin

- Nota penerimaan: dialog terisi ID kloter, pemasok, dan jam masuk dari sistem.
- Nota produksi: liter nira terisi dari jumlah ISI milik kloter itu, dan dapat diubah. ISI ditulis dalam kg sedangkan stok nira dalam liter; saran memakai 1 kg = 1 L agar cocok dengan angka di kertas dan kapasitas wajan 115.
- Bila kloter yang sudah dibukukan mendapat baris baru, admin dapat mengisi tambahan nira dalam pengesahan yang sama. Tambahan boleh dilakukan walau sebagian nira sudah dipakai karena tidak dapat membuat saldo negatif. Pengurangan tetap memakai aturan koreksi sekarang.

### 7. Kapan bertanya

Hanya kolom yang menentukan pencatatan yang ditanyakan: tanggal, pengirim, berat, dan jenis pada nota penerimaan; kloter, tanggal, wajan, jam turun, dan HASIL pada halaman produksi. Brix, gamping, ISI, TAMBAH, SIF, CHEF, dan nomor kendaraan yang tidak jelas diberi tanda di ringkasan dan tidak menahan KIRIM maupun pengesahan. Grade yang tertulis tetapi tidak jelas ditanyakan karena menentukan harga. Grade kosong berarti belum dinilai, bukan kesalahan; batch tetap menunggu grade.

### 8. Balasan WhatsApp

| Keadaan | Balasan |
| --- | --- |
| Benar | Ringkasan lalu `KIRIM` |
| Benar bersyarat | Ringkasan dengan ⚠️ di samping nilai yang kurang jelas; `KIRIM` tetap bisa |
| Meragukan | Satu pertanyaan dengan pilihan bernomor |
| Halaman yang sama, ada yang baru | "2 kloter baru, 3 baris baru" dan hanya rincian yang berubah |
| Halaman yang sama, tidak ada yang baru | "Sudah tercatat", tanpa perlu KIRIM |
| Nota penerimaan belum ada | Diminta mengirim nota itu lebih dulu |

### 9. Bacaan kedua oleh model visi

Satu potongan gambar per bagian terisi dikirim ke Gemini dengan keluaran terstruktur, tiga sekaligus, batas 20 detik per potongan. Ini mengirim lebih banyak isi nota mitra ke luar daripada baca ulang per kolom saat ini. Izin data mitra masih terbuka (OQ-011/012), sehingga fitur dibuat dengan `OCR_SECTION_VISION` yang mati secara bawaan. Menyalakannya adalah keputusan Farel.

## Perlu konfirmasi mitra

Rencana tidak bergantung pada jawaban ini. Artinya saya simpulkan dari hitungan satu halaman asli.

1. TAMBAH diduga gula tambahan dalam kg yang dikurangkan dari HASIL.
2. Angka kecil berpasangan diduga pembagian hasil masakan campuran ke dua kloter.
3. Angka di bawah nota tempel diduga berat setelah potongan 2% atau 8%; desimal di kanan bawah diduga rendemen.

Setelah ketiganya dikonfirmasi, hitungan itu dapat dipakai untuk menemukan salah baca. Itu pekerjaan terpisah.

## Diserahkan kepada pembangun

Ambang deteksi garis, cara menyamakan judul kolom yang salah baca, dan susunan kalimat WhatsApp selama isi pada bagian 8 terpenuhi.

## Sasaran penerimaan

| Ukuran | Sasaran |
| --- | --- |
| Templat baru, satu kloter | Satu blok, lima isi nota tempel, TGL/SIF/CHEF, dan semua baris |
| Halaman asli penuh | Semua bagian terisi ditemukan; tidak ada baris di kloter yang salah |
| Halaman sintetis difoto dua kali | Kloter pertama dikenali, hanya dua kloter baru ditambahkan |
| Waktu baca | Di bawah 240 detik |

Akurasi tulisan tangan diukur dan dilaporkan, tidak dijanjikan: bukti yang ada baru satu halaman terisi.
