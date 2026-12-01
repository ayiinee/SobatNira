# Ruang Kendali Owner: desain Agents berbasis insight

Tanggal: 1 Desember 2026. Disetujui Farel dalam percakapan (daftar fitur dan arah visual), implementasi penuh diminta dengan izin berimprovisasi.

## Maksud

Owner pabrik gula merah memahami bisnisnya lewat data yang sudah tercatat: menggali, menelusuri sampai nota, melihat pola, memahami proses, lalu mengambil keputusan dan mengoptimalkan kinerja pabrik. Agents bukan sekadar dashboard berlabel AI: AI memilih apa yang ditampilkan dan menjelaskannya, sistem menghitung semua angka.

## Tujuan

- Briefing yang langsung menjawab "apa yang penting sekarang" untuk periode terpilih.
- Insight per hal yang bisa diubah owner: pemasok, jenis tebu, brix, jeda giling, wajan, chef dan sif, grade, biaya.
- Setiap temuan punya dampak rupiah, alasan berbasis data, dan jalan ke sumbernya (kloter, batch, nota).
- Simulasi "bagaimana jika" dan target yang dipantau.
- Tanya bebas berbahasa Indonesia yang dijawab dengan angka resmi dan grafik.
- Tampilan Agents dirapikan total: tenang, rapi, satu momen visual kuat per layar.

## Bukan tujuan

- Model AI tidak menghitung, tidak melihat angka mentah, dan tidak menulis angka. Ia hanya memilih tampilan dari daftar tertutup.
- Tidak ada aksi tulis dari Agents (tidak mengubah data produksi), kecuali menyimpan target owner.
- Tidak ada push WhatsApp terjadwal pada rilis ini.

## Anti-tujuan

- Insight yang terdengar pintar tetapi tidak bisa dibuktikan ke kloter dan nota.
- Kesimpulan dari sampel terlalu kecil disajikan sebagai pasti.
- Tampilan ramai: emoji, gradasi, bayangan berat, semua kartu sama besar.

## Batasan

- Data resmi: snapshot kalkulasi terakhir per kloter, batch sah, grade per batch, penerimaan (berat, brix, jenis tebu), penggilingan (waktu, liter), biaya kloter. Chef dan sif dibaca dari header nota produksi sumber batch (`production_batches.source_revision_id`); cakupannya ditampilkan.
- Hanya owner pabrik (role `owner`) yang mengakses insight dan target.
- Periode maksimum 366 hari, maksimum 1500 kloter per permintaan; perbandingan otomatis ke periode sebelumnya dengan panjang sama.
- Kelompok dengan kurang dari 2 kloter (atau 3 batch untuk wajan/chef/sif) tidak dipakai untuk temuan.
- Zona waktu pabrik Asia/Jakarta.
- Flutter tanpa dependensi grafik baru: grafik digambar dengan `CustomPainter`.

## Pendekatan

1. **Lapisan metrik di server + simulasi di klien (dipilih).** NestJS membangun satu dataset fakta kloter dan batch per periode, menghitung KPI, rincian per dimensi, tren, dan temuan dengan fungsi murni yang teruji. Tanya memetakan pertanyaan ke pasangan metrik × dimensi (aturan dulu, model OpenRouter memilih enum). Simulasi dihitung di Flutter dari dataset yang sama agar slider responsif. Selaras dengan prinsip yang sudah ada dan riset (lapisan semantik 96–100% akurat vs text-to-SQL 80–91%).
2. **Text-to-SQL oleh model.** Fleksibel, tetapi salah angka bisa tak terlihat dan melanggar prinsip "angka dari sistem". Ditolak.
3. **Semua di klien.** Klien menarik data mentah dan menghitung sendiri. Logika bisnis pindah dari API (melanggar AGENTS.md: kalkulasi resmi di NestJS) dan berat untuk HP. Ditolak.

## Desain

### API (`apps/api/src/production/insights*.ts`)

- `GET /tenants/:t/factories/:f/production/insights?from&before[&synthetic]` (owner). Respons: `period`, `previous`, `kpis {current, previous}`, `flow` (tebu kg → nira L → gula kg → nilai → margin), `breakdowns` per dimensi, `trend` harian, `findings` terurut dampak rupiah, `briefing` (kalimat siap tampil), `coverage` (chef/sif, brix), `targets` dengan status, `simulation` (bahan simulasi: harga per grade, berat per grade, biaya tebu, rendemen per pemasok), `data_status`.
- Dimensi: `supplier`, `caneType`, `brix` (pita 1 °Bx), `wait` (pita jam dari datang ke giling), `wok`, `chef`, `shift`, `weekday`.
- Metrik per kelompok: jumlah kloter/batch, tebu kg, gula kg, rendemen %, margin per kg tebu, porsi grade teratas, rata-rata brix, rata-rata jeda jam.
- Temuan (aturan deterministik, masing-masing dengan `impactRupiah`, `evidence` id kloter, `action`): perubahan rendemen dan pendorong terbesarnya, pemasok di bawah rata-rata, ambang brix, efek jeda giling, kloter merugi, pergeseran grade teratas, wajan/chef/sif terlemah, target meleset, cakupan data rendah.
- Target: tabel `sobatnira.owner_targets` (metrik `rendemen`, `top_grade_share`, `margin_per_kg_sugar`, `wait_hours`), `GET/PUT .../production/insights/targets`.
- Tanya: halaman baru `insight` di `OwnerAssistant` dengan intent berbentuk `METRIC__DIMENSION` dan `BRIEFING`, `WHY_CHANGE`, `TOP_FINDING`. Jawaban menyertakan `chart` (data yang digambar klien), `sources`, `suggestions` lanjutan.

### Flutter (`apps/mobile/lib/features/agents/`)

- **Beranda Agents** diganti: kepala tenang (pabrik, periode), briefing, pita "Rantai rendemen" (momen visual), 4 angka kunci dengan perubahan vs periode sebelumnya, daftar Temuan, strip target, bilah Tanya, dan daftar alat.
- **Pola & Penyebab** (halaman baru): pilih dimensi dan metrik, satu grafik utama besar + daftar peringkat, tombol "Kenapa?" yang menampilkan temuan terkait.
- **Peta Proses**: Telusuri Produksi diberi diagram alur bertahap di atas pencarian kloter/batch yang sudah ada.
- **Simulasi** (baru): slider porsi grade teratas, harga tebu, rendemen, dan pengalihan pasokan ke pemasok terbaik; dampak margin langsung; simpan sebagai target.
- **Target** (baru): atur dan lihat progres.
- **Tanya**: panel memakai halaman `insight`, menampilkan grafik mini dari `chart`, chip sumber, dan saran lanjutan.
- Pantau Nota dan Laporan tetap, dirapikan mengikuti token baru.

### Arah visual

- Produk: ruang kerja owner untuk memahami pabrik gula merahnya dari catatan sendiri.
- Karakter: membumi, teliti, tidak terburu-buru.
- Dunia: halaman tebu, wajan mendidih, refraktometer brix, karung gula merah.
- Momen: pita Rantai rendemen di beranda; grafik utama di Pola & Penyebab.
- Tanda khas: angka yang bisa ditelusuri diberi garis bawah titik-titik; ketuk untuk melihat sumbernya.
- Warna: permukaan kertas `#FEFDF9` dan putih, garis rambut hijau 8%, teks utama `#174B35`, sekunder `#4A7160`, redup `#6B7F77`, aksen emas `#D3A734` hanya untuk satu angka penting/seleksi, perhatian oker `#B97105`, membaik hijau daun. Tanpa merah, gradasi, atau glow.
- Tipe: Inter 400/500/600, angka tabular. Skala 12/14/16/20/24/32.
- Gerak: satu urutan masuk di beranda, angka bertween saat periode berubah, grafik tergambar sekali, transisi naik-turun saat menelusuri. Menghormati `disableAnimations`.

## Diputuskan oleh builder

- Ambang temuan dan teks persis briefing, selama berbasis angka yang dihitung dan menyebut pembandingnya.
- Pembagian file dan nama komponen.
