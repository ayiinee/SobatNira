# Desain: ringkasan OCR WhatsApp yang mudah dibaca dan foto bertanda

Status: disetujui 2026-12-19.

## Maksud

Operator membaca ringkasan OCR di WhatsApp lalu menjawab pertanyaan sistem. Dalam uji staging dengan foto nota produksi asli, ringkasan sulit dibaca:

- hampir semua teks miring;
- `❓` dan `⚠️` muncul di tengah nilai;
- singkatan seperti `→ AP · 257 kg` tidak dijelaskan;
- detail baris diulang walau isinya sama;
- pertanyaan bercampur dengan data.

Operator juga tidak tahu bagian foto mana yang dimaksud sistem. Ringkasan yang lebih jelas dan foto bertanda mengurangi salah jawab dan foto ulang.

## Tujuan

1. Teks ringkasan rapi, terutama untuk nota produksi. Nota truk memakai gaya yang sama.
2. Sebelum teks, bot mengirim dua gambar:
   - **Ringkasan**: potongan area nota yang terbaca. Kolom diberi kotak warna: hijau yakin, kuning ragu, merah tidak terbaca. Nomor baris dicetak di kiri baris, sama dengan nomor di teks.
   - **Zoom pertanyaan**: potongan dekat kolom yang sedang ditanyakan, dengan kotak kuning tebal. Hanya dikirim bila ada pertanyaan dan kolomnya punya posisi.
3. Penanda di teks memakai warna yang sama dengan kotak: 🟡 ragu, 🔴 tidak terbaca.

## Bukan tujuan

- Mengubah OCR, ekstraksi, atau alur pertanyaan.
- Gambar untuk pesan selain hasil OCR, misalnya pengesahan admin atau daftar draf.
- Menyimpan gambar bertanda di R2. Gambar dibuat ulang saat dibutuhkan.

## Anti-tujuan

- Gambar yang gagal dibuat atau gagal dikirim tidak boleh menahan atau menghilangkan pesan teks. Teks tetap satu-satunya notice yang di-ack.
- Gambar tidak boleh memuat data selain nota itu sendiri.

## Batasan

- Koordinat bukti OCR (`evidence[].bbox`, `coordinate_space = ORIGINAL_IMAGE_NORMALIZED`) bernilai `[x, y, w, h]` ternormalisasi pada **sumbu piksel mentah** foto. Rotasi EXIF tidak diterapkan; lihat komentar di `apps/api/src/evidence/image-variant.ts`. Kotak harus digambar pada sumbu mentah. Gambar akhir baru diputar sesuai orientasi EXIF supaya tegak di HP.
- Image Docker (`node:24-bookworm-slim`) tidak punya font sistem. Teks di gambar memakai `apps/api/assets/fonts/Inter-Regular.ttf` lewat opsi `fontfile` di input teks `sharp`.
- Pekerjaan gambar memakai `imageWork` (`apps/api/src/evidence/image-work.ts`) supaya tidak membebani API.
- Integritas foto diperiksa seperti `renderImageVariant`: ukuran dan sha256 cocok dengan `media_assets`.
- Akses endpoint gambar sama dengan status revisi bagi operator: `AdapterGuard` dan header `X-Operator-Phone`. Operator lain tidak bisa mengambil gambar nota milik orang lain.
- Ambang ragu sama dengan teks: sumber `PADDLE_OCR` atau `GEMINI_REREAD` dengan `confidence < 0.9` (`LOW_CONFIDENCE` di `operator-copy.mjs`). Kolom berstatus selain `READ` (dan bukan `BLANK`, `NOT_YET_FILLED`, atau `NOT_PRESENT`) dihitung tidak terbaca.

## Pendekatan

| Pendekatan | Untung | Rugi |
|---|---|---|
| **Dipilih:** API membuat gambar, bridge mengirim | Foto asli, bukti, dan `sharp` sudah ada di API; bridge cukup mengunduh dan `sendMedia` | Endpoint baru di API |
| Bridge membuat gambar | Tidak ada endpoint baru | Bridge (VPS) harus mengunduh foto asli dan memasang library gambar sendiri; logika warna terduplikasi |
| Satu gambar ringkasan saja | Satu pesan lebih sedikit | Kolom kecil seperti tanggal sulit terlihat di HP |

Pengguna memilih ringkasan + zoom pertanyaan.

## Rancangan

### Teks

Contoh nota produksi:

```
🏭 *Nota Produksi* · #9852EC86
Tanggal 🔴 · Sif Pagi · Chef Farel

*Kloter dari nota tempel*
P. Ari Fin · 17 Nov · Brix 20 · CN · 9.100 kg

*Hasil masak*
1. Wajan 🔴 · turun 19.25 · AP 257 kg
2. Wajan 2 · turun 19.45 · AP 257 kg
3. Wajan 3 · turun 21.30 · AP 257 kg 🟡
Semua baris: Brix 115 · Isi 200 kg · Gamping 1
*Total: 3 masakan · 771 kg*

🟡 ragu  🔴 tidak terbaca — lihat kotak di foto

━━━━━━━━━━
❓ *Pertanyaan 1 dari 4: Tanggal produksi*
Terbaca "17 u" atau "17".
Balas dengan tanggalnya, contoh: *17-11-2026*
📷 Foto buram? Balas foto nota dengan foto baru + *FOTO ULANG*
```

Aturan:

- Tidak ada teks miring (`_..._`), kecuali yang memang sudah ada di luar ringkasan OCR.
- Nilai ragu diberi 🟡 dan nilai tidak terbaca diganti 🔴, tanpa `⚠️` atau `❓` di tengah nilai.
- Baris detail (Brix, Isi, Gamping, Tambah) yang sama persis di semua baris satu kloter digabung jadi `Semua baris: …`. Bila berbeda, tiap baris memakai detailnya sendiri.
- Legenda `🟡 ragu  🔴 tidak terbaca` hanya muncul bila salah satu penanda dipakai.
- Pertanyaan dipisah dengan garis `━━━━━━━━━━`. Judulnya `Pertanyaan N dari M: <label>`, lalu alasan dan kemungkinan, lalu cara menjawab.
- Perintah yang dipakai operator (`KIRIM`, `UBAH`, `JAWAB`, `FOTO ULANG`, `COBA LAGI`, `BARU`, `STATUS`, `JENIS`) tidak berubah.
- Isi `linkLines`, `stickerQuestion`, dan pesan non-ringkasan tetap sama, kecuali penanda dan teks miring.

### Gambar

Endpoint: `GET /internal/v1/whatsapp/documents/:documentId/revisions/:revisionId/preview?view=overview|question`, dengan header `X-Operator-Phone`. Responsnya `image/jpeg`. Kode 404 berarti tidak ada gambar untuk view itu.

- **overview:**
  - Kumpulkan semua bukti kolom pada aset revisi.
  - Potong ke gabungan kotaknya ditambah margin 4% di tiap sisi, dibatasi tepi foto.
  - Gambar kotak: hijau `#16a34a` tebal 3 px, kuning `#eab308` tebal 5 px, merah `#dc2626` tebal 5 px. Ketebalan diukur di gambar keluaran.
  - Cetak nomor baris global (sama dengan `rowNumber`) di kiri kotak `pan_number` tiap baris, dalam lencana putih berlatar gelap.
  - Hasil diperkecil ke lebar maksimal 1280 px.
- **question:**
  - Ambil kotak bukti kolom `pending_question.field_path`.
  - Potong area 3× lebar dan 4× tinggi kotak, berpusat di kotak, minimal 30% lebar foto, lalu dibatasi tepi foto.
  - Gambar kotak kuning tebal 6 px. Lebar keluaran maksimal 1024 px.
  - Untuk pertanyaan kode kloter dari nota tempel, pakai kotak `cane_label` blok itu; bila tidak ada, pakai gabungan kotak nota tempelnya.
- Tidak ada bukti yang cocok berarti 404. Foto tidak lolos integritas berarti 503.

### Bridge

Untuk notice `OCR_RESULT`, setelah `begin` siap dan sebelum mengirim teks:

1. Unduh `overview`, lalu `question` bila revisi punya `pending_question`. Batas waktu 8 detik per gambar.
2. Simpan ke direktori sementara, lalu kirim lewat `sendMedia` tanpa caption, membalas `reply_to_id` yang sama.
3. Apa pun hasil langkah 1–2, kirim teks seperti sekarang. Hanya kiriman teks yang menentukan `SENT` dan di-ack.
4. Kegagalan gambar dicatat dengan `observe({ event: 'whatsapp_notice_preview', outcome })`, lalu diabaikan.

`deliverNotice` menerima `sendMedia` sebagai argumen opsional. Tanpa argumen itu, perilakunya sama seperti sekarang.

## Diserahkan ke pembangun

- Cara menggambar kotak (`sharp` composite dengan SVG `rect`, atau cara lain), asalkan teks memakai `fontfile` Inter.
- Pemetaan orientasi EXIF 1–8 ke `rotate`/`flip`/`flop` pada gambar akhir.
- Kualitas JPEG (sekitar 80) dan nama file sementara.

## Risiko

- Foto WhatsApp biasanya dikirim ulang tanpa EXIF orientation, jadi cabang rotasi jarang terpakai. Tes tetap harus mencakup orientasi 6.
- Kotak bukti dari OCR bisa meleset. Gambar hanya menunjukkan apa yang OCR laporkan.
- Ada 3 dari 36 kolom pada nota uji tanpa bukti. Kolom itu tetap di teks, tetapi tidak berkotak.
