# Ruang Kendali Owner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agents owner menjadi ruang kerja insight: briefing, temuan berdampak rupiah, pola per dimensi, peta proses, simulasi, target, dan Tanya bebas, dengan tampilan baru.

**Architecture:** NestJS membangun dataset fakta kloter/batch per periode dan menghitung KPI, rincian, tren, temuan, dan briefing dengan fungsi murni. Flutter menggambar hasilnya dengan `CustomPainter` dan menghitung simulasi lokal dari bahan yang dikirim API. Tanya memetakan pertanyaan ke metrik × dimensi lewat aturan lalu enum OpenRouter.

**Tech Stack:** NestJS + pg (TypeScript), Flutter (Dart, tanpa dependensi baru), PostgreSQL migrasi bisnis.

**Spec:** `docs/superpowers/specs/2026-12-01-owner-insights-design.md`

## Global Constraints

- Semua angka dihitung server atau fungsi murni teruji; model hanya memilih enum.
- Akses insight dan target: role `owner` saja (`ForbiddenException` untuk lainnya).
- Periode ≤ 366 hari, ≤ 1500 kloter; pembanding = periode sebelumnya sepanjang sama.
- Kelompok < 2 kloter (atau < 3 batch untuk `wok`, `chef`, `shift`) tidak menghasilkan temuan.
- Zona waktu `Asia/Jakarta` untuk tanggal, hari, dan tren harian.
- Desimal uang dan kg sebagai string di API; Dart memformat `id-ID` dengan angka tabular.
- Warna: `#174B35`, `#4A7160`, `#6B7F77`, `#D3A734`, `#B97105`, `#FEFDF9`; tanpa merah, gradasi, glow, emoji.
- Hormati `MediaQuery.disableAnimations`.

## Review Focus

- Periode tanpa kloter atau tanpa snapshot: semua bagian kosong dengan ajakan yang jelas, tanpa pembagian nol.
- Kloter terbuka (belum ada snapshot/hasil): ikut tebu tetapi tidak ikut rendemen/margin; `data_status` partial.
- Chef/sif kosong di sebagian besar batch: dimensi tetap tampil dengan cakupan, tanpa temuan dari sampel kecil.
- Harga grade berbeda antar batch untuk kode yang sama: harga simulasi = rata-rata tertimbang berat.
- Pertanyaan Tanya di luar kosakata dan tanpa OpenRouter: jawaban `unsupported` dengan saran, bukan error.

---

### Task 1: Fungsi metrik insight (API)

**Files:**
- Create: `apps/api/src/production/insights-metrics.ts`
- Test: `apps/api/test/insights.test.cjs`

**Interfaces:**
- Produces:
  - `type LotFact = { id, code, supplierId, supplier, caneType: string|null, brix: number|null, receivedAt: string, milledAt: string|null, caneKg: number, juiceLiters: number|null, sugarKg: number|null, valueRupiah: number|null, costRupiah: number|null, marginRupiah: number|null, closed: boolean, batches: BatchFact[] }`
  - `type BatchFact = { id, code, lotId, wok: number, occurredAt: string, weightKg: number, grades: {code, weightKg, pricePerKg}[], chef: string|null, shift: string|null }`
  - `kpis(lots): Kpis` (`caneKg, sugarKg, rendemen, valueRupiah, costRupiah, marginRupiah, marginPerKgSugar, topGrade, topGradeShare, waitHours, lots, batches, openLots`)
  - `breakdown(lots, dimension: Dimension): Group[]` (`key, label, lots, batches, caneKg, sugarKg, rendemen, marginPerKgCane, topGradeShare, brix, waitHours`)
  - `trend(lots): {day, caneKg, sugarKg, rendemen, marginRupiah}[]`
  - `flow(lots)`, `findings(current, previous, targets)`, `briefing(k, prev, findings, periodLabel)`, `simulationInputs(lots)`
- [ ] Tes: `kpis` menghitung rendemen = gula/tebu hanya dari kloter berhasil, `topGrade` = kode harga rata-rata tertinggi, `waitHours` rata-rata jam datang→giling.
- [ ] Tes: `breakdown('brix')` membuat pita `15–16`, `16–17`; `breakdown('wok')` level batch; kloter tanpa brix masuk `Tanpa data`.
- [ ] Tes: `findings` mengurutkan dampak rupiah; pemasok 1 kloter tidak memicu temuan; temuan kloter merugi menjumlah kerugian; perubahan rendemen menyebut pendorong terbesar.
- [ ] Tes: `briefing` menyebut angka dan pembanding; periode kosong menghasilkan kalimat ajakan.
- [ ] Implementasi, `npm run build && node --test test/insights.test.cjs` PASS, commit.

### Task 2: Endpoint insight, target, dan migrasi (API)

**Files:**
- Create: `apps/api/src/production/insights.ts` (service + controller), `apps/api/migrations/041_owner_targets.sql`
- Modify: `apps/api/src/production/production.module.ts`, `apps/api/scripts/database-runtime-grants.sql`, `apps/api/scripts/database-factory-isolation.sql` (jika tabel pabrik di-RLS di sana)
- Test: `apps/api/test/insights.test.cjs`

**Interfaces:**
- Produces: `GET production/insights` → `{ period, previous, kpis:{current,previous}, flow, breakdowns:Record<Dimension,Group[]>, trend, findings, briefing:string[], coverage:{chef,shift,brix}, targets, simulation, data_status }`; `GET/PUT production/insights/targets` body `{ targets: {metric, value}[] }`.
- `Insights.facts(access, from, before, synthetic): Promise<LotFact[]>` satu query baca.
- [ ] Tes dengan `query` palsu: owner saja; periode > 366 hari ditolak; respons merakit bagian dari fakta.
- [ ] Migrasi `owner_targets(tenant_id, factory_id, metric, value numeric, updated_by, updated_at, PK(tenant,factory,metric))`, RLS + revoke seperti tabel produksi lain, grant `sobatnira_app`.
- [ ] Build, tes, commit.

### Task 3: Tanya halaman insight (API)

**Files:** Modify `apps/api/src/production/assistant.ts`; Test `apps/api/test/owner-assistant.test.cjs`

**Interfaces:** Halaman `insight`; intent `BRIEFING`, `TOP_FINDING`, `WHY_CHANGE`, dan `<METRIC>__<DIMENSION>` (metrik `RENDEMEN|MARGIN|TOP_GRADE|SUGAR|WAIT`, dimensi `SUPPLIER|CANE_TYPE|BRIX|WAIT|WOK|CHEF|SHIFT|WEEKDAY|DAY`). Jawaban menambah `chart: {kind:'bars'|'line', metric, unit, points:{label,value,key}[]}`.
- [ ] Tes `route('insight', 'pemasok mana rendemen paling tinggi')` → `RENDEMEN__SUPPLIER`; `'kenapa margin turun'` → `WHY_CHANGE`; jawaban memuat `chart.points` terurut.
- [ ] Implementasi memakai `Insights.report`, build, tes, commit.

### Task 4: Klien insight dan data demo (Flutter)

**Files:** Modify `agents_backend.dart`, `review_api.dart`; Create `agents_insight_demo.dart`; Test `test/features/agents/insight_model_test.dart`

**Interfaces:** `AgentsBackend.insights(AgentPeriod) → Future<Json>`, `targets() / saveTargets(List<Json>)`; demo backend mengembalikan dataset konsisten dari fixture 17 kloter.

### Task 5: Token dan komponen visual (Flutter)

**Files:** Create `agents_theme.dart` (warna, angka tabular, format), `agents_charts.dart` (`RankBars`, `TrendLine`, `ScatterChart`, `FlowRibbon` dengan `CustomPainter`), `agents_parts.dart` (`TraceNumber`, `KpiTile`, `FindingTile`, `SectionHeader`); Test golden-free widget tests untuk format dan semantik.

### Task 6: Beranda Agents baru

**Files:** Rewrite `agents_page.dart`; Test `test/features/agents/agents_hub_test.dart` (briefing, temuan terurut, kosong, buka alat).

### Task 7: Pola & Penyebab, Simulasi, Target

**Files:** Create `pola_page.dart`, `simulasi_page.dart` (+ `simulation.dart` fungsi murni), `target_page.dart`; Test `simulation_test.dart`, widget test pola dan target.

### Task 8: Peta Proses dan Tanya

**Files:** Modify `telusuri_produksi_page.dart` (diagram alur di atas), `tanya_panel.dart` (grafik dari `chart`, chip sumber, saran); Test tanya chart render.

### Task 9: Rapikan halaman lain, verifikasi, rilis

- [ ] Pantau Nota, Laporan, Analisis memakai token baru (tanpa ubah perilaku).
- [ ] `flutter analyze`, `flutter test`, `npm test`, screenshot web demo, review, commit, deploy VPS + migrasi.
