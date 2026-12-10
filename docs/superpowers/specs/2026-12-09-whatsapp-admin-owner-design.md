# WhatsApp untuk admin dan owner: kabar pabrik dan ruang tanya

Tanggal: 9 Desember 2026. Status: menunggu persetujuan Farel. Semua nama, kode, dan angka di sini sintetis.

Tanda **[Farel]** berarti diputuskan Farel dalam diskusi. Tanda **[usulan]** berarti pilihan penulis yang boleh dikoreksi. Farel menyerahkan pemilihan kejadian kepada penulis dan menyetujui daftarnya.

## Maksud

Mitra masih mengetahui keadaan pabrik dari chat biasa. Mereka mengeluh karena perlu tahu setiap proses: apa yang sudah jalan, kapan, dan berapa stok tebu yang belum dan sudah diproses. WhatsApp menjadi pintu kedua SobatNira. Admin dan owner mendapat kabar tanpa bertanya, dan owner bisa bertanya balik di chat yang sama.

## Keadaan sekarang

- WhatsApp hanya melayani operator. Antrean `whatsapp_notices` terikat ke revisi nota dan nomor pengirim foto.
- Asisten owner ada di balik `OWNER_AGENT_ENABLED`, tetapi harus diawali `ASISTEN`, sesinya habis dalam satu jam, jawabannya teks saja, dan aplikasi tidak punya layar untuk menyambungkan nomor.
- Tanya AI di aplikasi (`OwnerAssistant`, `answerInsight`) lebih mampu. Aturan kata kunci memilih maksud, model hanya dipanggil bila aturan gagal dan hanya boleh mengembalikan satu pilihan dari daftar, dan semua angka dihitung API. Jawabannya sudah membawa data grafik.
- Gateway OpenClaw memakai `dmPolicy: allowlist`, jadi nomor yang tidak ditulis di konfigurasi server ditolak sebelum sampai ke SobatNira.

## Tujuan

- Owner tahu posisi setiap kloter dan stok tebu tanpa bertanya kepada orang pabrik.
- Admin tahu nota mana yang harus diperiksa dan mana yang sudah terlalu lama.
- Owner bertanya dengan bahasa biasa di WhatsApp dan mendapat angka yang sama dengan aplikasi, disertai grafik bila membantu.
- Permintaan owner kepada admin punya jawaban dan tidak tercecer.

## Bukan tujuan

- Mengesahkan, mengoreksi, atau mengubah data produksi dari WhatsApp. Admin perlu membandingkan foto dan angka berdampingan di aplikasi.
- Grup WhatsApp. Angka keuangan bisa terbaca semua anggota.
- Kabar ke pemasok tebu.
- WhatsApp Cloud API. Baileys tetap dipakai sampai ada akses resmi **[Farel]**.
- Tahap 3: temuan mingguan, peringatan target, pesan suara, dan pencocokan stok lapangan **[Farel]**.

## Anti-tujuan

- Kabar begitu sering sampai bot dibisukan.
- Angka di chat berbeda dari aplikasi, atau angka yang belum disahkan tampil seolah resmi.
- AI menulis angka atau penyebab.
- Layanan operator terganggu karena fitur ini.

## Pendekatan

Untuk ruang chat:

- **A. Menu dan kata kunci.** Cepat dan murah, tetapi pertanyaan bebas sering gagal.
- **B. AI memahami maksud, sistem menghitung dan menyusun jawaban. Dipilih [Farel].** Bahasa bebas dengan angka yang bisa dipercaya. Topiknya terbatas pada yang disiapkan.
- **C. AI bebas membaca data dan menulis jawaban.** Paling luwes, tetapi angka bisa dikarang dan data keuangan mitra keluar ke penyedia AI.

Untuk kabar hanya ada satu cara yang cocok: antrean baru dengan aturan klaim, mulai, dan tanda terima yang sama seperti antrean operator. Menumpang di `whatsapp_notices` tidak cocok karena tabel itu mewajibkan revisi nota dan penerima operator.

## Desain

### 1. Menyambungkan nomor

- Admin dan owner membuka **Pengaturan > WhatsApp saya**, mengisi nomornya, lalu menekan **Sambungkan**. Aplikasi membuka WhatsApp dengan pesan `SAMBUNG <kode>` yang sudah terisi dan juga menampilkan kodenya untuk disalin. Kode berlaku 10 menit, sekali pakai, dan hanya dari nomor yang diisi.
- Sambungan berlaku sampai diputus **[Farel]**. Cara memutus: tombol di aplikasi atau `PUTUS` di chat. Akses diperiksa ulang pada setiap pesan dan setiap pengiriman, jadi keanggotaan yang dinonaktifkan langsung menghentikan keduanya.
- Sambungan berlaku per pabrik. Satu nomor hanya boleh dipakai satu akun. Bila satu akun tersambung ke beberapa pabrik, kabar menyebut nama pabrik, dan `PABRIK` memilih pabrik untuk pertanyaan **[usulan]**.
- Nomor disimpan terenkripsi untuk pengiriman dan sebagai sidik untuk pencarian, mengikuti pola `sealReportTarget` dan `owner_agent_sessions`.
- Sesi satu jam yang lama tidak dibawa. Owner menyambung ulang sekali.
- Gateway diubah agar menerima DM dari semua nomor, dan NestJS yang memutuskan aksesnya. Nomor tak dikenal mendapat paling banyak satu balasan per 24 jam, dan fotonya langsung dihapus dari folder sementara gateway. Penghapusan ini harus berfungsi sebelum gateway dibuka. Grup tetap dimatikan.

### 2. Kabar

Setiap kabar dibuat dalam transaksi yang sama dengan kejadiannya dan hanya sekali per kejadian.

| Kabar | Pemicu | Owner | Admin |
| --- | --- | --- | --- |
| Truk masuk | Nota penerimaan pertama kali dilaporkan | Langsung | Langsung, sebagai tugas periksa |
| Mulai dimasak | Kode kloter pertama kali dilaporkan pada halaman produksi | Langsung | Langsung, sebagai tugas periksa |
| Kloter selesai | Kloter ditutup di aplikasi | Langsung, dengan gula per grade | Rangkuman |
| Nota lama | 2 jam menunggu admin | Rangkuman | Pengingat sekali |
| Tebu lama menunggu | Menunggu melewati target jeda owner, atau 12 jam bila target kosong | Langsung sekali | Langsung sekali |
| Belum ada laporan | Lihat di bawah | Rangkuman | Langsung |
| Rangkuman sif | 06.00, 14.00, 22.00 WIB | Ya | Ya |

**Dilaporkan** berarti operator mengetik KIRIM, atau admin mengesahkan nota yang diisi manual tanpa KIRIM, mana yang lebih dulu. Nota yang tidak terbaca dan menunggu diisi admin ikut dihitung di `TUGAS` dan Nota lama sejak tugasnya dibuat.

Jam sif berasal dari catatan lapangan (pagi 06.00–14.00, siang 14.00–22.00, malam 22.00–06.00) dan berlaku untuk semua pabrik. Jam sif, batas 2 jam, dan batas 12 jam adalah **[usulan]** yang disimpan sebagai konstanta bernama. Jadwal per pabrik menunggu konfirmasi mitra.

**Nota lama** dihitung per nota sejak laporan pertama yang belum diperiksa. Foto lanjutan dan KIRIM berikutnya tidak mengulang hitungan. Hitungan berhenti saat nota disahkan atau dikembalikan, dan pengingat dikirim sekali per putaran.

**Tebu lama menunggu** mencakup truk yang sudah dilaporkan walau belum sah, dan tidak mencakup kloter yang sudah muncul di halaman produksi walau halamannya belum sah.

Foto masuk, hasil OCR, dan koreksi kecil tidak dikabarkan. KIRIM ulang setelah dikembalikan tidak mengulang kabar truk atau kabar mulai dimasak. Kloter yang dibuka lalu ditutup lagi dikabarkan kembali dengan tanda "diperbarui".

Kabar dari KIRIM selalu bertanda **belum disahkan**. Nota hanya mencatat jam wajan turun, bukan jam mulai masak. Karena itu kabar menulis "wajan pertama turun 08.10" bila jamnya terbaca, atau tanggal produksinya saja bila tidak. Waktu foto dikirim tidak dipakai sebagai jam masak. Kabar tidak memuat rupiah; uang hanya muncul saat owner bertanya **[usulan]**, karena notifikasi terlihat di layar kunci.

**Belum ada laporan.** Diperiksa satu jam sebelum sif berakhir, bila pada sif itu belum ada foto halaman produksi dan masih ada kloter yang menunggu atau sedang dimasak. Operator yang mengirim foto apa pun pada sif itu diingatkan, karena mereka terbukti sedang bertugas. Bila tidak ada, atau sampai sif berakhir tetap kosong, admin dikabari. Operator yang tidak terlihat bertugas tidak diganggu. Pabrik tanpa kloter aktif tidak diingatkan.

**Penggabungan.** Kabar pertama langsung dikirim. Kabar berikutnya untuk penerima yang sama dalam 10 menit dikumpulkan dan dikirim sebagai satu pesan.

**Jam tenang.** Bawaan 22.30–05.30 WIB dan bisa diubah atau dimatikan per orang. Kabar pada jam itu ditahan. Bila rangkuman jatuh paling lama satu jam setelah jam tenang selesai, kabar yang tertahan ikut di dalamnya. Bila tidak, semuanya dikirim sebagai satu pesan saat jam tenang selesai. Rangkuman yang jatuh di dalam jam tenang dikirim sekali setelahnya dengan angka terbaru.

**Pengaturan.** Tiap orang bisa mematikan setiap jenis kabar per pabrik. Semua menyala setelah tersambung. `ATUR` di chat menunjukkan letak pengaturan di aplikasi.

**Bila gateway mati.** Kabar yang terlambat lebih dari 30 menit digabung menjadi satu pesan "Kabar yang terlewat" berisi paling banyak 8 kejadian dan jumlah sisanya. Tidak ada kejadian yang dibuang diam-diam. Dari beberapa rangkuman yang terlewat, hanya yang terbaru dikirim. Kiriman yang hasilnya tidak pasti tidak diulang.

Contoh:

```
🚛 Tebu masuk, 08.12
SRY-091226-1A
4.200 kg, BL, brix 18,5
⏳ Belum disahkan

Balas pesan ini untuk bertanya.
```

```
🏭 Rangkuman sif pagi, 9 Des

Stok tebu resmi
• Belum digiling: 12.400 kg (3 kloter)
• Digiling 24 jam terakhir: 8.150 kg (2 kloter)

Menunggu pengesahan
• Tebu masuk 4.200 kg, belum dihitung di atas
• 1 kloter sudah mulai dimasak, 3.900 kg, masih dihitung belum digiling

Posisi kloter
• MKM-091226-1A  dimasak, 6 wajan
• KBN-081226-1A  menunggu giling, 14 jam

👉 Dahulukan KBN-081226-1A, paling lama menunggu.
```

### 3. Stok dan posisi kloter

Satu perhitungan di API dipakai rangkuman, `STOK`, dan jawaban chat.

- **Belum digiling** adalah saldo resmi `cane_stock_entries`, sama dengan kartu Stok tebu di aplikasi.
- **Digiling 24 jam terakhir** adalah berat kloter yang waktu gilingnya (`milling_records.occurred_at`) jatuh dalam 24 jam sebelum pesan. Hari kalender tidak dipakai karena giling pukul 22.00–24.00 tidak akan muncul di rangkuman mana pun. Giling yang lebih lama tetapi baru disahkan dalam 24 jam itu ditulis pada baris terpisah, "Baru disahkan".
- Nota yang sudah KIRIM tetapi belum sah ditampilkan terpisah, seperti contoh di atas.
- Giling tercatat per kloter utuh. Tidak ada tampilan "sebagian sudah digiling".
- Posisi kloter: menunggu pengesahan, menunggu giling, dimasak, selesai. Kloter dianggap dimasak sejak kodenya dilaporkan pada halaman produksi, dengan tanda bila belum sah.
- Urutan giling memakai tebu yang paling lama menunggu. Daftar dibatasi 8 kloter, lalu "dan N lainnya".
- Data sintetis tidak pernah tercampur dengan data resmi.

### 4. Ruang tanya

Semua pesan dari nomor tersambung bisa berupa bahasa biasa. Awalan `ASISTEN` tetap diterima dan diabaikan.

**Topik**

| Topik | Contoh | Owner | Admin |
| --- | --- | --- | --- |
| Stok dan posisi | "tebu yang belum digiling berapa" | Ya | Ya |
| Lacak kloter | "SRY-091226-1A sampai mana" | Ya | Ya |
| Foto nota | "lihat fotonya" | Ya | Ya |
| Nota yang menunggu | `TUGAS`, "nota apa yang belum disahkan" | Ya | Ya |
| Kloter dibanding biasanya | "kok lama, biasanya berapa jam" | Ya | Jeda saja |
| Semua topik insight di aplikasi | "pemasok mana rendemennya paling bagus" | Ya | Tidak |
| Ringkasan produksi dan banding periode | "bandingkan bulan ini dan bulan lalu" | Ya | Tidak |
| Laporan PDF atau Excel | "kirim laporan minggu lalu" | Ya | Tidak |
| Teruskan ke admin | "tolong cek" | Ya | Tidak |

**Memahami pertanyaan.** Aturan kata kunci lebih dulu, lalu model. Model menerima teks yang disamarkan dan topik terakhir, lalu hanya boleh mengembalikan pilihan dari daftar: topik, ukuran, kelompok, dan periode. Kode kloter diambil oleh aturan dan diganti `[KLOTER]` sebelum teks dikirim. Nomor telepon, email, dan ID juga disamarkan. Data produksi tidak dikirim. Model tidak memilih kloter, penerima, atau pabrik.

**Konteks.** Membalas sebuah pesan bot memakai kloter, topik, dan periode pesan itu, sampai 30 hari. Tanpa balasan, konteks terakhir berlaku 30 menit. Bila kabar gabungan memuat beberapa kloter, bot menanyakan yang mana dengan pilihan bernomor. Periode bawaan adalah 30 hari terakhir dan selalu disebut dalam jawaban.

**Bentuk jawaban.** Jawaban utama paling banyak enam baris, batasan data bila ada, lalu paling banyak tiga pilihan bernomor. Angka pilihan berlaku untuk pesan yang dibalas, atau pesan bot terakhir selama 30 menit. Bila ada data grafik, gambar PNG dikirim dengan jawaban sebagai keterangannya. Gambar memakai warna dan font aplikasi, terbaca di layar 360 px, dan menyebut judul, periode, serta satuan. Bila gambar gagal dibuat, teks tetap dikirim.

```
SRY-091226-1A sudah menunggu 5 jam.
Rata-rata pabrik 3,2 jam (30 hari terakhir).
[gambar: jeda giling per pemasok]

1. Kloter lain yang menunggu
2. Teruskan ke admin
```

**Di luar topik.** Bot berkata belum bisa menjawab dan menawarkan tiga topik terdekat. Bila layanan AI mati, kata kunci tetap berfungsi dan bot menjawab dengan cara yang sama.

**Lacak kloter** menampilkan masuk, disahkan, wajan pertama turun, digiling, jumlah batch, hasil, dan selesai, masing-masing dengan waktunya. Tahap tanpa catatan ditulis "belum tercatat". Foto dikirim satu per permintaan.

**Laporan** memakai ekspor yang sudah ada. Setelah siap, berkas dikirim ke chat. Bila berkas lebih dari 10 MB atau pengiriman gagal pasti, bot mengarahkan ke unduhan di aplikasi. Topik ini hanya tampil bila `REPORT_EXPORT_ENABLED` menyala.

### 5. Teruskan ke admin

- Owner membalas kabar atau jawaban dengan "tolong cek", `TERUSKAN <pesan>`, atau memilih nomornya. Aturan mengirim langsung. Bila maksud itu hanya ditebak model, bot meminta kepastian dulu.
- Semua admin pabrik yang tersambung menerima pesan owner apa adanya, paling panjang 500 huruf, beserta kloter atau notanya. Pesan ini selalu berdiri sendiri supaya bisa dibalas: tidak digabung, tidak masuk rangkuman, dan tidak kedaluwarsa. Pada jam tenang admin, pesan dikirim setelah jam itu selesai.
- Admin menjawab dengan membalas pesan itu. Jawaban pertama langsung diteruskan ke owner, juga pada jam tenang owner karena owner yang meminta, dengan nama admin dan menutup permintaan. Admin lain yang membalas sesudahnya diberi tahu bahwa permintaan sudah dijawab.
- Bila 4 jam di luar jam tenang admin belum dijawab, owner dikabari sekali **[usulan]**.
- Bila tidak ada admin yang tersambung, owner langsung diberi tahu dan tidak ada permintaan dibuat.

### 6. Nomor yang juga operator

- Foto selalu masuk alur operator. Admin atau owner yang bukan operator diberi tahu bahwa foto nota dikirim dari nomor operator.
- Perintah operator yang ada (`STATUS`, `KIRIM`, `UBAH`, `JAWAB`, `BARU`, `FOTO ULANG`, `JENIS`, `COBA LAGI`) tetap milik alur operator bila nomornya operator aktif.
- Membalas sebuah pesan selalu mengikuti asal pesan itu. Angka tanpa balasan menjawab pertanyaan operator yang terbuka lebih dulu, lalu pilihan bernomor.
- Operator yang tidak tersambung sebagai admin atau owner tidak merasakan perubahan apa pun, kecuali pengingat belum ada laporan.

### 7. Keandalan dan privasi

- Antrean operator didahulukan. Antrean baru tidak boleh menahan ringkasan OCR.
- Semua pengiriman memakai protokol klaim, mulai, dan tanda terima versi 2 yang ada. Pengiriman yang tidak pasti ditandai, bukan diulang.
- Paling banyak 20 pertanyaan per nomor per menit.
- Isi pertanyaan tidak disimpan, kecuali pertanyaan yang gagal dijawab: teks yang sudah disamarkan disimpan 30 hari untuk menambah topik **[usulan]**. Pesan yang diteruskan disimpan bersama jawabannya.
- Tabel baru mengikuti pemisahan role, RLS, dan grant yang ada. Offboarding admin (`revoke_factory_employee_channels`) ikut memutus sambungan ini.

## Ukuran keberhasilan

1. Owner tidak lagi bertanya manual soal stok. Diukur lewat obrolan dengan mitra setelah dua minggu.
2. Waktu dari KIRIM sampai disahkan menurun.
3. Kurang dari satu dari lima jenis kabar dimatikan pengguna.

Data untuk ukuran 2 dan 3 sudah tersimpan oleh sistem. Tidak ada dasbor baru.

## Batasan

- Fitur mati secara bawaan di balik `WHATSAPP_ROLES_ENABLED`. Saat mati, perilaku operator dan rute yang ada tidak berubah. Saat menyala, jalur ini menggantikan perintah `ASISTEN` yang lama.
- Migrasi hanya dijalankan pada proyek Supabase demo. Konfigurasi OpenClaw yang diubah hanya profil SobatNira.
- Push, migrasi demo, dan deploy menunggu izin Farel.
- Tidak ada dependensi baru. `sharp` dan font Inter sudah tersedia di API.
- Pengujian memakai data dan nomor sintetis. Pengiriman gambar lewat gateway nyata diuji terpisah dengan nomor tim.
- PRD menyatakan owner tidak otomatis menerima kabar laporan baru. Dokumen ini mengubahnya untuk owner yang menyambungkan nomornya sendiri.

## Diserahkan kepada pembangun

Nama tabel dan kolom, pembagian berkas, bentuk endpoint internal, cara gambar berpindah dari API ke gateway, susunan kata selama mengikuti nada contoh, dan tata letak layar WhatsApp saya selama memakai komponen Pengaturan yang ada.
