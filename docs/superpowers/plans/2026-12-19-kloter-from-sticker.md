# Kloter Dikenali dari Nota Tempel, Tidak Dibaca OCR

**Acuan:** Blueprint OCR (dokumen tim, di luar Git), 2026-12-19.

## Aturan dari blueprint

- Satu nota penerimaan (truk) = satu kloter. ID kloter unik dibuat sistem dari isi nota penerimaan (pengirim, tanggal, jenis tebu, urutan), contoh `MJT-260926-2A`.
- Kode kloter tidak ditulis di nota dan tidak dibaca OCR, baik di nota penerimaan maupun nota produksi.
- Di nota produksi, kloter dikenali dari nota tempel: isi nota tempel dicocokkan dengan nota penerimaan yang sudah tercatat.
- Operator tidak pernah mengetik kode kloter.

## Keadaan kode sekarang

- Sudah sesuai: `kloter_codes` membuat ID saat nota penerimaan dikonfirmasi, dan `resolveStickers` mencocokkan nota tempel ke nota penerimaan, lalu mengisi `cane_label` sebagai `SYSTEM_DERIVED`.
- Belum sesuai:
  1. Untuk bagian dengan nota tempel, hasil baca OCR pada `cane_label` (misalnya teks "TGL PROD. : 17-11-") tetap tersimpan sebagai `raw_value` dan bukti. Isu AI `AMBIGUOUS_FIELD` pada path itu juga ikut tersimpan.
  2. Pertanyaan WhatsApp untuk nota tempel menawarkan "Ketik kodenya, misalnya JAWAB ...".

## Tugas

1. **API: abaikan bacaan kloter pada bagian bernota tempel.**
   - Di `sticker-match.ts`, tambah `ignoreStickerLabelReading(note, issues)`.
   - Untuk setiap blok dengan `sticker`, kecuali yang `cane_label`-nya sudah `SYSTEM_DERIVED` atau dikoreksi manusia, kosongkan bacaan OCR: status `NOT_PRESENT`, nilai `null`, tanpa bukti dan alternatif.
   - Hapus isu non-stiker pada `cane_blocks.N.cane_label`.
   - Panggil sebelum `resolveStickers` pertama di `processing.ts`.
   - Tes: `test/sticker-match.test.cjs`.
2. **Bridge: jangan minta operator mengetik kode.**
   - Hapus baris "Ketik kodenya" dari pertanyaan `STICKER_DOUBTFUL` dan `STICKER_RECEIPT_NOT_FOUND` di `operator-copy.mjs`.
   - Pertanyaan nota penerimaan yang belum ada menyebut isi nota tempel (pengirim, tanggal), supaya operator tahu nota truk mana yang harus dikirim.
   - Tes: `test/operator-copy.test.cjs`.
3. **Deploy dan uji.**
   - `railway up`, lalu salin plugin ke VPS.
   - Uji alur blueprint: kirim nota penerimaan, KIRIM, kirim nota produksi, dan pastikan kloter terisi ID otomatis.

## Di luar cakupan

- Nota penerimaan masih menerima `kloter_code` hasil OCR sebagai cadangan di query pencocokan. Tidak mengganggu, karena nota format baru tidak punya kolom itu.
- Melatih ulang atau mengubah layanan OCR Python.
