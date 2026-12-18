# Plan: Overview dashboard superadmin

Spec: `docs/superpowers/specs/2026-12-18-admin-overview-dashboard-design.md`. Semua perubahan ada di `apps/admin/src/pages/`.

## Tugas

1. **Data murni:** buat `overview-data.ts` dan `overview-data.test.ts`.
   - `attentionItems(...)`: susun butir peringatan dari status sistem, kuota, adopsi, kualitas AI, tarif, dan tagihan. Urutkan dari danger, lalu warn, lalu info. Setiap butir punya `href`.
   - `delta(cur, prev)`: hitung perubahan relatif. Hasilnya null jika pembanding 0 atau tidak ada.
   - `costShares(costs)`: jumlahkan `byKind` per jenis dan urutkan menurun. Tarif kosong dihitung terpisah.
   - `factoryRanking(adoption)`: urutkan pabrik menurut nota disahkan dan tandai pabrik yang tidak aktif.
   - `noteFlow(adoption, aiQuality)`: susun tahapan foto, draf, disahkan, lalu tanpa koreksi.
   - `quotaRows(quota)`: hitung persentase pemakaian per pabrik dan urutkan dari yang tertinggi.
   - Tes: urutan dan isi peringatan, delta, komposisi biaya, dan peringkat.
2. **Panel:** buat `OverviewPanels.tsx`.
   - Panel berisi `StatusStrip`, `AttentionList`, `MrrTrend` (ECharts, bulan terpilih diberi aksen emas), `FactoryRanking`, `QuotaUsage`, `NoteFlow`, `CostMix`, dan `TenantMargin`.
   - Setiap panel memakai `PanelBody`, yang menampilkan skeleton, error dengan tombol coba lagi, atau isi panel.
3. **Halaman:** tulis ulang `OverviewPage.tsx`.
   - Muat semua query secara paralel lewat React Query.
   - Header berisi pemilih bulan, waktu terakhir diperbarui, dan tombol Muat ulang.
   - Kartu angka menampilkan perubahan dibanding bulan lalu.
4. **Gaya:** buat `overview.css`.
   - Grid berjenjang dengan jarak kelipatan 4 px.
   - Di bawah 1100 px, susunan dua kolom. Di bawah 720 px, satu kolom.
5. **Verifikasi:**
   - `npm test` dan `npm run build` di `apps/admin`.
   - Cek pratinjau di 5180 dengan screenshot pada lebar desktop dan sempit.
   - Pastikan konsol bersih.
