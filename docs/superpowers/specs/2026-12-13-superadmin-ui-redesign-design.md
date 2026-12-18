# Redesign UI Dashboard Superadmin

Status: disetujui arah (A→B dipilih user, pendekatan A dipilih user). Detail lain adalah keputusan saya selama user tidur; ditandai *(keputusan saya)*.

## Maksud

Dashboard superadmin (`apps/admin`) sudah lengkap secara fungsi (Fase 0–6) tetapi tampil sebagai HTML polos (`styles.css` 16 baris, gaya inline). Tim SobatNira memakai dashboard ini untuk membaca kondisi pilot dan bertindak: onboarding tenant, suspend, paket, kuota, tagihan, izin support. Redesign ini membuatnya bersih ala iOS, mudah dinavigasi, memberi umpan balik jelas pada tiap aksi, dan layak ditunjukkan sebagai produk startup, tanpa mengubah perilaku bisnis.

## Tujuan

- Semua layar (login, daftar MFA, verifikasi MFA, 15 halaman, error/kosong/memuat) memakai satu sistem desain.
- Navigasi: sidebar sudut terbalik dengan pill aktif yang meluncur, breadcrumb, command palette ⌘K / Ctrl+K untuk lompat ke halaman atau tenant.
- Aksi tulis: dialog stepper dengan validasi langsung, ringkasan sebelum konfirmasi, animasi sukses, toast.
- Status data: skeleton saat memuat, empty state yang mengajak bertindak, error state dengan tombol "Coba lagi".
- Animasi kuat tapi cepat (≤ 450 ms untuk navigasi), menghormati `prefers-reduced-motion`.
- Mode pratinjau lokal dengan data sintetis untuk memeriksa semua layar tanpa login, tidak ikut ke build produksi.

## Bukan tujuan

- Tampilan HP/tablet (keputusan user: laptop/desktop saja). Lebar minimum 1024 px.
- Mode gelap.
- Endpoint API baru, perubahan aturan bisnis, perubahan definisi metrik atau teks definisi (`revenue-definitions.ts`).

## Anti-tujuan (gagal walau jalan)

- Tampilan "dashboard shadcn" generik: semua kartu identik, gradien dekoratif, label HURUF BESAR, emoji.
- Animasi yang menahan kerja: transisi halaman yang membuat user menunggu, animasi berulang tanpa pemicu.
- Hilangnya perilaku yang ada: Idempotency-Key per dialog (dipakai ulang saat retry), gating modul `me.modules`, sign-out saat 401, alasan wajib untuk aksi tertentu, ekspor CSV, period di query URL.

## Arah visual (dipilih: B "Lembar melayang")

Seluruh aplikasi dibingkai hijau SobatNira; konten berada di lembar kanvas bersudut 20 px yang "melayang" dengan jarak 10 px dari tepi kanan/atas/bawah. Menu aktif sidebar adalah pill berwarna kanvas yang menyambung ke lembar dengan dua sudut terbalik (cekung) di atas dan bawahnya. Prototipe acuan: `.superpowers/brainstorm/*/content/interaksi.html`.

### Token *(keputusan saya, diturunkan dari `apps/mobile/lib/sobatnira_ui.dart`)*

| Token | Nilai | Pakai |
|---|---|---|
| `--green` | #174B35 | bingkai, tombol utama, kartu hero |
| `--green-hover` | #2B624B | hover tombol utama |
| `--leaf` | #4A7160 | teks sekunder di atas hijau, tren positif |
| `--gold` | #D3A734 | tanda merek, satu titik perhatian |
| `--ink` | #14231C | teks utama |
| `--muted` | #6B7A73 | teks sekunder |
| `--line` | #E3E8E4 | garis, border |
| `--canvas` | #F6F7F4 | lembar konten, pill aktif |
| `--surface` | #FFFFFF | kartu, tabel, dialog |
| `--danger` | #B3261E | error, aksi destruktif |
| `--warn-bg` / `--warn` | #FBF1D6 / #8A5A00 | peringatan (kuota, telat) |
| `--ok` | #2F7A52 | validasi benar, sukses |

- Font: Inter (file TTF disalin dari `apps/mobile/assets/sobatnira/fonts`), angka `font-variant-numeric: tabular-nums`. Skala: 12 / 13 (dasar) / 14 / 16 / 20 / 24 / 32; judul halaman 24 semibold, letter-spacing -0.02em.
- Radius berhierarki: lembar 20, dialog 22, kartu 14, input/tombol 10, pill/badge 999.
- Bayangan hanya untuk lapisan yang melayang (dialog, toast, palette), bukan kartu. Kartu memakai border 1 px `--line`.
- Ikon: Lucide, stroke 1.75–2.
- Satu kartu hero (hijau penuh) per halaman analitik paling banyak; yang lain putih.

## Pendekatan (dipilih: A)

1. **Sistem desain sendiri + pustaka kecil (dipilih).** CSS variables + komponen milik sendiri, ditambah `motion` (animasi, layout animation untuk pill sidebar), `@radix-ui/react-dialog` dan `@radix-ui/react-tooltip` (aksesibilitas), `lucide-react` (ikon), `cmdk` (command palette). Khas, ringan, kontrol penuh.
2. Tailwind + shadcn/ui: cepat, tapi tampilannya generik dan semua halaman ditulis ulang ke utilitas.
3. UI kit lengkap (Mantine/Ant): berat, sulit dibentuk ala iOS dengan sudut terbalik.

CSS: satu file token + file per komponen (CSS biasa, diimpor oleh komponennya) *(keputusan saya: tanpa CSS-in-JS, tanpa preprocessor)*.

## Komponen

- **Shell**: bingkai hijau, sidebar 232 px (merek, grup menu dengan ikon, profil + keluar di bawah), lembar konten dengan topbar (breadcrumb, tombol pencarian ⌘K). Pill aktif memakai `layoutId` motion sehingga meluncur antar menu. Konten maksimum 1280 px.
- **Transisi halaman**: `AnimatePresence` per route: masuk opacity 0→1, y 8→0, blur 2→0, 350 ms spring; keluar 120 ms fade.
- **CommandPalette**: ⌘K / Ctrl+K; berisi halaman yang boleh diakses (sesuai modul) dan tenant dari cache query `tenants` bila sudah dimuat. Enter membuka, Esc menutup.
- **Button** (primary, secondary, ghost, danger; ukuran sm/md; state loading dengan spinner dan lebar tetap; tekan scale 0.97).
- **Field / TextField / SelectField / DateField / TextArea**: label di atas, hint di bawah, validasi: tampil setelah blur atau setelah mencoba lanjut; border merah + guncang singkat + pesan; border hijau + "benar" untuk email. `aria-invalid`, `aria-describedby`.
- **Stat** (kartu angka): label, angka dengan animasi hitung naik (900 ms, ease-out, hanya saat nilai berubah), catatan kecil, tooltip definisi, seluruh kartu bisa jadi tautan.
- **Badge** (netral, sukses, peringatan, bahaya).
- **Segmented** (pilihan periode ala iOS, indikator meluncur) menggantikan tombol preset di RangePicker; input tanggal tetap ada.
- **DataTable**: kartu putih, header lengket, hover baris, chevron bila baris bisa diklik, tombol ekspor CSV ghost dengan ikon, empty state di dalam tabel, baris yang baru berubah disorot sekejap.
- **Skeleton**, **EmptyState** (ikon, kalimat, aksi opsional), **ErrorState** (pesan dari `apiErrorMessage`, tombol "Coba lagi" yang memanggil `refetch`).
- **Toast**: tumpukan kanan bawah, spring masuk, hilang 4 s, sukses/gagal; teks aksi sama dengan label tombol ("Simpan paket" → "Paket disimpan").
- **ActionDialog → stepper**: tetap API props yang sama (`title, confirmLabel, reasonRequired, fields, onSubmit, onClose`). Langkah: (1) isian `fields` bila ada, (2) alasan bila `reasonRequired` + ringkasan isian, (3) layar sukses dengan centang tergambar lalu tutup otomatis 1,1 s dan toast. Aksi tanpa isian dan tanpa alasan: satu langkah konfirmasi. Indikator langkah tampil hanya bila langkah > 1. Idempotency-Key tetap satu per pembukaan dialog. Gagal kirim: tetap di langkah terakhir dengan pesan error, tombol dapat diulang.
- **Grafik**: tema ECharts dari token (warna seri hijau → daun → emas → abu), animasi bawaan ECharts 600 ms, tooltip bergaya kartu.

## Login dan MFA

Layar terbagi: kiri panel hijau dengan merek dan gambar tebu (`apps/mobile/assets/sobatnira/art/hero-cane.png`, disalin), kanan kartu form. Indikator tiga langkah "Masuk · Pasang autentikator · Verifikasi" (langkah 2 hanya untuk akun yang belum punya MFA; akun yang sudah punya melihat "Masuk · Verifikasi"). Kata sandi dengan tombol tampil/sembunyi dan peringatan Caps Lock. Kode 6 digit: enam kotak, auto-maju, mendukung tempel, kirim otomatis saat lengkap, guncang saat salah. QR di kartu dengan kunci manual yang bisa disalin (feedback "Disalin").

## Mode pratinjau

`VITE_ADMIN_PREVIEW=1 npm run dev` (dan hanya saat `import.meta.env.DEV`): melewati Supabase, memakai token `preview`, dan menjawab semua endpoint `/platform/*` dari data sintetis yang sesuai `src/api/types.ts`, dengan jeda 300–600 ms agar skeleton terlihat. `?screen=login|enroll|verify` menampilkan layar auth. Aksi tulis berhasil dan memperbarui data di memori. Modul pratinjau diimpor dinamis di balik pengecekan `import.meta.env.DEV`; sebuah tes memastikan build produksi tidak memuat teks penanda data pratinjau.

## Batasan

- Stack tetap: React 19, Vite 8, TypeScript, TanStack Query/Table, ECharts, Vitest. Node 24.
- Teks UI Bahasa Indonesia, kalimat biasa (bukan huruf besar semua).
- Tidak menyentuh `apps/api`, `apps/mobile`, `apps/ai`.
- Tes yang ada harus tetap lulus; `npm run build` bersih.

## Yang diserahkan ke pembangun

Tata letak tiap halaman mengikuti data yang ada: halaman analitik = baris Stat + grafik + tabel; halaman operasi = tabel + aksi. Urutan kartu Overview mengikuti prioritas: pendapatan (hero), pabrik aktif, nota disahkan, tanpa koreksi, biaya per nota, kuota. Copy baru mengikuti suara yang ada.
