# Audit integrasi SobatNira dengan style branch aktif

Tanggal audit: 18 Desember 2026.
Baseline aktual: branch-backup-main4, f9b59cabd8f7a8aa883b91cce44a60ef3b4809e4.
Sumber: feat/kloter-production-review, c1ce39b56596398ddfa1472ed7bb49cf524e6922.
Status: audit kode; belum merge, belum verifikasi render atau pengujian integrasi.
Baseline aktual berbeda dari checkout c249c6e pada percakapan sebelumnya.
Selisih keseluruhan: 555 file, 38809 penambahan dan 7962 penghapusan baris.

## Perubahan visual terkonfirmasi dari diff

| Area | Baseline | Sumber | Perlakuan integrasi yang diusulkan |
| --- | --- | --- | --- |
| Font dasar/token warna | Inter, token bersama | Tidak ada perubahan keluarga font/token warna dasar di sobatnira_ui.dart; pubspec.yaml dan aset tidak berubah | Pertahankan |
| Header detail bersama | Chevron hijau tanpa bingkai; judul 18 | Opsi outlinedBack: IconButton.outlined, latar putih, border niraLine, arrow_back_rounded, judul NiraType.metric; ada bayangan bawah | Pertahankan chevron, ukuran dan latar lama; bawa parameter/logika yang dibutuhkan |
| Header Pengaturan/subhalaman | Header datar niraPaper | Varian gradient #102E24 ke niraGreen, teks/ikon terang, radius bawah 36, ukuran judul NiraType.title | Pertahankan style lama |
| Menu Pengaturan | Profil dan daftar PABRIK & TIM / PRODUKSI & PERHITUNGAN | Profil dan pengelompokan ulang: Operasional produksi, Pabrik & tim, Akun & notifikasi, Penyimpanan data; latar #E1E8E2 | Bawa fitur/menu baru dengan struktur visual baseline; pemetaan diperlukan |
| Keluar | TextButton | Tombol outlined merah dan dialog konfirmasi | Pertahankan bentuk tombol lama; dialog konfirmasi dapat dibawa |
| Beranda | Profil tanpa callback notifikasi; tanpa slot kuota | Tombol lonceng filled putih dan slot banner kuota | Elemen fungsi baru; perlu ditata dengan style baseline |
| Kartu kloter review | Teks putih pada kartu emas | Teks #123A2C; label status dari model | Pertahankan warna lama; bawa label status yang akurat |
| Badge status | Ikon watch_later, opsi onGoldSurface | Ikon schedule, latar pending #F1E5C8; state netral baru, opsi onPaper | Pertahankan style state lama; tambah state baru secara konsisten |
| Panel detail kloter | Style baseline | Bayangan panel #1A0B231A blur 10 offset 0,3; item #100B231A blur 4 offset 0,1 | Pertahankan style baseline |
| Ringkasan laporan | Nama pabrik dan nilai | Tambahan periode, ikon kalender, coverage dan indent nama pabrik | Data baru dipertahankan; tata letak disesuaikan baseline |
| Tab/navigasi | Tab mendatar dan latar default | Opsi tab stacked, backgroundColor, floatingNavigationBackgroundColor dan perhitungan clearance | Pertahankan default lama; gunakan opsi hanya untuk kebutuhan responsif |
| Ekspor laporan | Gagal atau sukses | Status EXPIRED, teks kedaluwarsa dan aksi Buat laporan baru | Integrasikan perilaku; gunakan style tombol baseline |
| Superadmin web | Baseline terpisah | Redesain luas auth, shell, tabel, analitik dan operasi; fitur platform tambahan | Cakupan belum dipilih pengguna |

## Kelompok fungsi yang perlu dibawa dan diuji

- Produksi: alur batch/kloter, reservasi dan transfer nira, penutupan, riwayat dan stok gula.
- Laporan: ekspor owner, riwayat ekspor, kedaluwarsa, periode dan cakupan laporan.
- Pengaturan: izin support owner, WhatsApp, kuota/notifikasi dan menu terkait.
- Backend/API/database: migrasi, validasi/otorisasi, cache, platform dan notifikasi WhatsApp.
- AI/OCR: parser produksi, pencocokan nota/kloter, evidence dan pemrosesan bagian halaman.

Integrasi tidak cukup dengan mengembalikan seluruh folder UI lama: file halaman mencampur tampilan, parameter baru, dan logika layanan. Perlu port per komponen dan pengujian Flutter/API/AI sesuai area yang dibawa. Audit ini berbasis kode, bukan daftar perubahan visual yang sudah dirender satu per satu.

## File Flutter yang berbeda
apps/mobile/lib/features/agents/agents_page.dart
apps/mobile/lib/features/beranda/beranda_page.dart
apps/mobile/lib/features/beranda/home_page.dart
apps/mobile/lib/features/beranda/quota_banner.dart
apps/mobile/lib/features/kloter/batch_detail_page.dart
apps/mobile/lib/features/kloter/batch_draft_page.dart
apps/mobile/lib/features/kloter/batch_juice_reservation_page.dart
apps/mobile/lib/features/kloter/batch_trace_page.dart
apps/mobile/lib/features/kloter/demo_production.dart
apps/mobile/lib/features/kloter/detail_fields.dart
apps/mobile/lib/features/kloter/juice_transfer_page.dart
apps/mobile/lib/features/kloter/juice_volume.dart
apps/mobile/lib/features/kloter/kloter_card.dart
apps/mobile/lib/features/kloter/kloter_detail_page.dart
apps/mobile/lib/features/kloter/kloter_detail_widgets.dart
apps/mobile/lib/features/kloter/kloter_list_page.dart
apps/mobile/lib/features/kloter/kloter_process_page.dart
apps/mobile/lib/features/kloter/lot_closure_page.dart
apps/mobile/lib/features/kloter/lot_history_page.dart
apps/mobile/lib/features/kloter/official_batch_workflow.dart
apps/mobile/lib/features/kloter/production_catalog_page.dart
apps/mobile/lib/features/kloter/production_lot_editor.dart
apps/mobile/lib/features/kloter/sugar_stock_page.dart
apps/mobile/lib/features/laporan/connected_report_controls.dart
apps/mobile/lib/features/laporan/connected_reports.dart
apps/mobile/lib/features/laporan/owner_report_export_page.dart
apps/mobile/lib/features/laporan/printable_report.dart
apps/mobile/lib/features/laporan/production_recap.dart
apps/mobile/lib/features/laporan/production_recap_section.dart
apps/mobile/lib/features/laporan/report_detail_page.dart
apps/mobile/lib/features/laporan/report_expiry_notifications.dart
apps/mobile/lib/features/laporan/report_export_history.dart
apps/mobile/lib/features/laporan/report_export_page.dart
apps/mobile/lib/features/laporan/report_export_sheet.dart
apps/mobile/lib/features/laporan/report_pdf.dart
apps/mobile/lib/features/pekerjaan/intake_lot_dialog.dart
apps/mobile/lib/features/pekerjaan/manual_note_form.dart
apps/mobile/lib/features/pekerjaan/pekerjaan_page.dart
apps/mobile/lib/features/pekerjaan/production_api.dart
apps/mobile/lib/features/pekerjaan/review_api.dart
apps/mobile/lib/features/pekerjaan/review_detail_page.dart
apps/mobile/lib/features/pengaturan/connected_expenses_page.dart
apps/mobile/lib/features/pengaturan/connected_settings_page.dart
apps/mobile/lib/features/pengaturan/cost_correction_inbox.dart
apps/mobile/lib/features/pengaturan/harga_biaya_page.dart
apps/mobile/lib/features/pengaturan/operator_history_page.dart
apps/mobile/lib/features/pengaturan/pengaturan_page.dart
apps/mobile/lib/features/pengaturan/production_masters_page.dart
apps/mobile/lib/features/pengaturan/settings_catalog_page.dart
apps/mobile/lib/features/pengaturan/settings_demo.dart
apps/mobile/lib/features/pengaturan/settings_forms_page.dart
apps/mobile/lib/features/pengaturan/settings_general_page.dart
apps/mobile/lib/features/pengaturan/settings_widgets.dart
apps/mobile/lib/features/pengaturan/support_access_page.dart
apps/mobile/lib/features/pengaturan/whatsapp_page.dart
apps/mobile/lib/sobatnira_ui.dart
apps/mobile/lib/widgets/adaptive_value.dart
apps/mobile/lib/widgets/page_frame.dart
apps/mobile/lib/widgets/page_header.dart
apps/mobile/lib/widgets/report_summary_card.dart
apps/mobile/lib/widgets/review_status_label.dart
apps/mobile/lib/widgets/settings_page_ui.dart

Keputusan checklist dan hasil integrasi terbaru: lihat integrasi-style/spec.md. Usulan awal pada tabel di atas telah digantikan keputusan pengguna.
