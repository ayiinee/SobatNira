# Keputusan yang dibutuhkan dari tim

Keputusan tim 25 November 2026 tentang berat grade, nira campuran, alokasi hasil/biaya,
koreksi biaya, serta akses sementara admin/owner dicatat pada
[perbaikan backend](../backend-remediation.md). Butir di bawah tetap berlaku untuk
bagian yang belum diputuskan, seperti harga efektif, pengelolaan master, dan pilot.

| Prioritas | Keputusan | Perilaku selama terbuka |
| --- | --- | --- |
| P0 | Produk, tim UI, dan backend menyepakati visibilitas Laporan dan ekspor Flutter admin. PRD menempatkan laporan manajemen serta ekspor pada owner. Implementasi Flutter yang aktif memberi akses Laporan/Rekap/PDF bagi admin dalam alur penerimaan saat ini. Inventaris caller B1 CSV dan laporan B1 sebelum menyelaraskan akses. | Rute dan widget resmi yang sudah dipakai tetap berjalan. Capability baru menolak admin. Rute B1 tidak dipakai sebagai sumber angka capability. |
| P1 | Tim dan mitra menyepakati harga efektif per grade, sumber harga, biaya resmi, tanggal berlaku dan zona waktu, persetujuan, serta dampak koreksi historis. Register internal masih menandai aturan angka dan visibilitas biaya sebagai terbuka. | Harga batch dan biaya kloter eksplisit tetap disimpan dengan audit dan snapshot saat sah. Formulir master Harga & Biaya tetap sesi demo. |
| P1 | Konfirmasi assignment shift, pengelolaan akses, metadata pabrik, dan mapping OCR apabila akan diubah menjadi pengaturan produksi. | Catalog Pegawai & WhatsApp, Pemasok, dan Jenis tebu memakai API. Menu lainnya memakai state sesi sintetis di mode lokal. |
| P1 | Mitra mengonfirmasi arti tiga hitungan di halaman produksi: TAMBAH (diduga gula tambahan dalam kg yang dikurangkan dari HASIL), angka kecil berpasangan (diduga pembagian hasil masakan campuran ke dua kloter), serta angka di bawah nota tempel dan desimal di kanan bawah (diduga berat setelah potongan 2% atau 8% dan rendemen). | TAMBAH disimpan apa adanya. Angka kecil di kolom tanpa judul disimpan sebagai teks mentah. Tidak ada yang dipakai dalam kalkulasi. |
| P1 | Mitra mengonfirmasi jam pergantian sif, batas nota disebut lama, dan batas tebu disebut lama menunggu untuk kabar WhatsApp. | Rangkuman dikirim pukul 06.00, 14.00, dan 22.00 WIB. Nota disebut lama setelah 2 jam. Tebu disebut lama menunggu setelah 12 jam bila owner belum mengisi target. |
| P2 | OQ-011/012 tentang holdout anonim, izin data mitra (termasuk menyalakan `OCR_SECTION_VISION`, yang mengirim potongan setiap bagian halaman ke Gemini), retensi media, model Gemini/OpenRouter, anggaran token, dan pilot WhatsApp/R2. | Gunakan fixture sintetis di workstation dan CI. PaddleOCR CPU tetap jalur dasar. Penyetelan model, klaim akurasi mitra dan p95 pilot menunggu data. |
| P3 | Verifikasi bucket R2 privat, kebijakan retensi, kolom ekspor untuk pilot, dan penyediaan tombol unduh laporan percakapan pada UI tim. Setujui aktivasi pairing owner dan notifikasi WhatsApp pada akun staging. | Worker persisten dan API unduhan PDF/XLSX memakai scope pemohon owner dengan opt-in. Chat menyampaikan ID laporan setelah status READY. PDF Flutter tetap memakai workflow yang ada. |
| P3 | Tetapkan ukuran dan periode baku saat pengguna hanya menyebut “kontribusi terbesar”. Sahkan referensi rework lintas batch resmi bila diperlukan. | Agent meminta basis pada pertanyaan ambigu. Untuk permintaan eksplisit berdasarkan tanggal penerimaan kloter batch, peringkat mL memakai debit batch sah. Rework B1 terpisah dan relasi yang belum resmi disebutkan pada jawaban. |
| P3 | Pertimbangkan pilot Langflow lanjutan hanya jika ada kebutuhan orkestrasi yang terbukti. | Runtime POC sesuai dengan data native pada lima panggilan dan menambah latensi. Native OpenClaw/NestJS dipakai untuk jalur aktif. |

## Sudah diputuskan

OQ-001/006/007/008 ditutup oleh [desain alur OCR](../superpowers/specs/2026-12-08-ocr-blueprint-design.md) yang disetujui Farel pada 8 Desember 2026.

| Hal | Keputusan |
| --- | --- |
| Identitas kloter | Sistem membuat ID seperti `MKM-260926-1A` saat operator mengirim KIRIM untuk nota penerimaan. ID tidak berubah setelah dibuat. |
| Label kloter di halaman produksi | Nota tempel dicocokkan dengan nota penerimaan dari tanggal, berat, pengirim, jenis tebu, dan brix. Bila ragu, operator memilih. Nota tempel format lama tidak didukung. |
| Identitas dan masa berlaku halaman | Halaman dikenali dari kloter di dalamnya dan tetap dapat dilanjutkan dengan foto yang lebih baru. |
| Rujukan revisi | Foto menjadi revisi otomatis bila tepat satu halaman cocok dan isinya tidak bertentangan. Selain itu operator membalas ringkasan lama atau memakai `BARU`. |
| Satuan ISI | Kilogram. Saran nira untuk admin memakai 1 kg = 1 L dan dapat diubah. |
| Angka di kanan atas nota penerimaan | Diabaikan. |
