# Tiket Markdown lokal

- Gunakan satu folder per fitur di `.scratch/<fitur>/`.
- Simpan spesifikasi di `.scratch/<fitur>/spec.md`.
- Simpan satu tiket per file di `.scratch/<fitur>/issues/<NN>-<slug>.md`.
  Mulai dari `01` dan beri nomor tiket penghambat lebih dulu.
- Catat `Status:` di bagian atas tiket implementasi sesuai [label triage](triage-labels.md).
  Catat dependensi dengan `Blocked by:` dan riwayat diskusi di bawah `## Comments`.
- Saat skill meminta publikasi, tulis ke path lokal yang sesuai.
  Saat membaca tiket, gunakan path yang diberikan atau cari nomornya dalam folder fitur terkait.
- Buat folder `.scratch/` saat spesifikasi atau tiket pertama ditulis.

## Wayfinding operations

- Simpan peta di `.scratch/<fitur>/map.md` dan tiket keputusan di folder `issues/` yang sama.
- Pakai `Type:` (`research`, `prototype`, `grilling`, atau `task`) dan `Blocked by:`
  untuk mencatat jenis dan dependensi tiket keputusan.
- Jika tidak ada tiket yang ditunjuk, ambil tiket terbuka dengan nomor terendah yang
  belum diklaim dan semua penghambatnya sudah `resolved`. Simpan `Status: claimed`
  sebelum mulai.
- Setelah selesai, tambahkan `## Answer`, ubah status ke `resolved`, lalu tautkan
  ringkasan jawaban di bagian Decisions so far pada peta.
