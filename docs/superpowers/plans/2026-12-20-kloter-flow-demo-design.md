# Alur Data Kloter Mengikuti Desain Demo — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Mode tersambung berperilaku seperti desain demo yang sudah ada. Desain itu tidak diubah; yang disambungkan hanya alur datanya.

**Architecture:**
- **Saat KIRIM nota penerimaan:** dibuat `sobatnira.lots` dengan kode kloter.
- **Saat KIRIM nota produksi yang cocok:** baris wajannya tampil sebagai batch draf. Datanya dibaca dari nota, belum dari tabel batch resmi.
- **Saat admin Verifikasi penggilingan:**
  - Penggilingan dibukukan.
  - Batch resmi berstatus draf dibuat dari baris nota, dengan ID yang sama dengan batch draf tadi.
  - Setelah itu admin memvalidasi tiap batch lewat alur batch yang sudah ada.

**Spec (keputusan tim, 2026-12-19/20):**
- Desain demo lokal (port 8085) adalah acuan: kartu kloter kuning/hijau, detail kloter, tab Tebu masuk/Penggilingan dengan tombol Verifikasi, Batch 1-2-3, dan detail batch dengan tombol Validasi.
- Menu dan halaman Pekerjaan dihapus.
- 1 baris wajan = 1 batch.
- Nira batch = isi wajan. Isi dalam kg dipakai langsung sebagai liter.
- Urutan: Verifikasi tebu masuk → Verifikasi penggilingan → Validasi tiap batch. Tuntas setelah semuanya sah.
- Harga grade mengikuti program development: A Rp20.000, B Rp18.000, C Rp15.000.

## Global Constraints

- Tidak ada layar atau widget baru. Perubahan Dart terbatas pada menghapus Pekerjaan dan mengaktifkan tombol Verifikasi yang sudah ada di mode tersambung.
- Fungsi otoritas DB (`api_create_batch`, `api_transition_batch`) tidak dilonggarkan: batch resmi tetap dibuat oleh admin, setelah penggilingan sah.
- Kode batch unik per pabrik (`UNIQUE(tenant_id,factory_id,code)`), sehingga formatnya `<kode kloter>-B<wajan>`.
- Grade nota dicocokkan ke master: kode persis, atau huruf pertamanya ("AP" → A).

## Tasks

1. **Hapus Pekerjaan.** Hapus menu di Pengaturan, tautan di notifikasi, `PekerjaanPage` beserta tesnya, dan sesuaikan tes yang memakai menu itu.
2. **Kloter saat KIRIM.** `ensureKloterLot` dipanggil di `assignKloterCode`. Tesnya ada di `test/kloter-lot.test.cjs`.
3. **Tombol Verifikasi.**
   - `KloterProcessPage` menampilkan tombol Verifikasi yang sudah ada di mode tersambung bila ada nota menunggu.
   - Task nota diambil dari `KloterReviewNotes.forLot` milik main.
   - Tombol membuka `ReviewDetailPage`.
4. **Batch draf dari nota.**
   - `GET production/batches?lotId` menambahkan baris wajan dari nota produksi yang sudah KIRIM dan cocok dengan kloter, selama batch resminya belum ada.
   - `GET batches/:id` melayani ID batch draf tersebut.
   - `POST approve` untuk batch draf ditolak dengan pesan "Verifikasi penggilingan dulu".
5. **Batch resmi saat Verifikasi penggilingan.** `ProductionMilling.post` membuat batch draf resmi dalam transaksi yang sama, dengan ID yang sama seperti di Task 4.
6. **Staging.**
   - Tambah master grade A/B/C di staging.
   - Deploy API dan web.
   - Cek RFN-171126-1A di Beranda → Tinjau, Kloter → Perlu Ditinjau, dan Batch 1-3.
