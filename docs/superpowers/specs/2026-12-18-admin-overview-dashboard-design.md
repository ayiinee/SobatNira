# Overview dashboard superadmin: desain

## Maksud

Overview adalah halaman pertama yang dibuka superadmin setiap pagi. Halaman ini dipakai untuk cek kesehatan bisnis dan masalah harian. Dalam sekitar dua menit, halaman harus menjawab empat pertanyaan berikut, berurutan:

1. Ada yang rusak atau macet?
2. Apa yang perlu ditangani hari ini?
3. Bisnis tumbuh atau turun?
4. Pelanggan memakai produk, dan apakah itu menguntungkan?

Versi sebelumnya hanya berisi enam kartu angka untuk satu bulan. Belum ada tren, belum ada pembanding dengan bulan lalu, dan belum ada daftar tindakan.

## Tujuan

- Strip status sistem: layanan gagal, antrean macet, dan job OCR gagal.
- Daftar "Perlu perhatian" yang diurutkan menurut tingkat keparahan. Setiap butir berupa tautan ke halaman tempat masalahnya ditangani.
- Kartu angka dengan perubahan dibanding bulan lalu.
- Satu grafik utama: tren MRR 12 bulan. Bulan terpilih ditandai dengan aksen emas.
- Panel pendukung dengan bentuk berbeda dari grafik utama:
  - pabrik paling aktif dan paling sepi, berupa daftar dengan bar tipis;
  - pemakaian kuota per pabrik;
  - alur nota dari foto ke draf, disahkan, lalu tanpa koreksi;
  - komposisi biaya, berupa satu bar bertumpuk dan daftar;
  - margin per tenant.

## Bukan tujuan

- Endpoint backend baru, termasuk data harian. API belum punya data harian, jadi semua tren bersifat bulanan.
- Mengubah halaman lain.

## Anti-tujuan

- Kartu dihias dengan sparkline atau ikon.
- Grafik pelangi.
- Satu error memblokir seluruh halaman. Setiap panel memuat dan gagal sendiri-sendiri.

## Pendekatan

| Pendekatan | Keterangan | Status |
| --- | --- | --- |
| A. Frontend menyusun dari endpoint yang ada | Memakai `overview` (bulan ini dan bulan lalu), `metrics/revenue` (12 bulan), `metrics/adoption`, `metrics/ai-quality`, `costs`, `quota`, `invoices`, dan `system/status`. Ada sekitar 9 request paralel, jauh di bawah batas 120 per menit. Setiap panel punya status muat sendiri. | Dipilih |
| B. Satu endpoint agregat baru di backend | Butuh migrasi, tes DB, dan deploy API. Lebih lambat dikirim, dan setiap panel jadi terikat ke satu kegagalan. | Tidak dipilih |
| C. Gabungan A dan B, ditambah endpoint data harian | Ditunda sampai benar-benar dibutuhkan. | Ditunda |

## Arah visual

- **Produk:** pusat kendali tim SobatNira untuk memantau pabrik gula pelanggan. Yang dipantau: pendapatan, pemakaian nota, kualitas AI, dan biaya.
- **Karakter:** tenang, teliti, sedikit hangat.
- **Dunia:** pabrik gula dan kebun tebu. Warnanya hijau daun dan emas gula, sesuai token yang sudah ada.
- **Momen:** grafik MRR, dan pita alur nota dari foto sampai tanpa koreksi.
- **Ciri khas:** penanda emas untuk "bulan terpilih" di grafik dan label periode.
- **Chrome:** tetap netral. Warna hanya muncul untuk makna: merah untuk rusak, emas untuk peringatan, hijau untuk baik.

## Keputusan builder

- File baru:
  - `pages/overview-data.ts` berisi fungsi murni beserta tesnya;
  - `pages/OverviewPanels.tsx`;
  - `pages/overview.css`.
- Hanya superadmin yang memakai halaman ini. Karena itu, semua modul diasumsikan tersedia. Jika satu panel gagal (403/500), panel itu menampilkan error dan tombol coba lagi.
- Di mode pratinjau, fixture tidak membedakan bulan. Akibatnya, perubahan dibanding bulan lalu di sana selalu 0. Ini diterima.
