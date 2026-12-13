# Fase 5 Overview BI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Halaman depan dashboard superadmin yang meringkas bisnis satu bulan dalam satu layar. Setiap kartu menautkan ke layar detail yang angkanya sama, ditambah layar Pendapatan (MRR, logo churn, NRR, margin kotor per tenant).

**Architecture:** `GET /platform/overview?month` tidak punya SQL sendiri. NestJS memanggil repository yang sama dengan layar detail (adopsi, kualitas AI, biaya, kuota, pendapatan) memakai periode yang sama, jadi angkanya pasti sama. Indikator pendapatan berasal dari satu fungsi baru, `sobatnira.platform_revenue(p_from date, p_to date)`, di migrasi 055. Di admin, rute hash bisa membawa periode (`#/ai-quality?from=…&to=…`, `#/costs?month=…`), sehingga tautan kartu membuka layar detail pada periode yang sama.

**Tech Stack:** PostgreSQL (fungsi definer), NestJS + `pg`, `node:test` (.cjs); React 19 + Vite + TanStack Query, Vitest.

**Spec:** [rencana induk, Fase 5](2026-12-10-superadmin-master-plan.md#fase-5-overview-bi), ditambah keputusan di bawah.

## Keputusan (berlaku untuk semua task)

1. **Periode overview** adalah satu bulan kalender Jakarta (`month=YYYY-MM`, default bulan ini, divalidasi `parseMonth`). Untuk adopsi dan kualitas AI, bulan itu diubah menjadi rentang hari `from = YYYY-MM-01` sampai `to = hari terakhir bulan`, lalu dilewatkan ke `parseRange(from, to)`. Tautan kartu memakai hari yang sama.
2. **Kartu dan sumbernya** (setiap angka diambil apa adanya dari respons layar detail):
   - Pabrik aktif mingguan: `adoption.weeklyActiveFactories`. Selalu "7 hari terakhir dari sekarang", tidak mengikuti bulan; tooltip menyebutnya.
   - Nota disahkan: `aiQuality.approved`.
   - Persen tanpa koreksi: `aiQuality.approvedWithoutCorrection / aiQuality.approved`. Nilai `null` jika `approved = 0`.
   - Biaya per nota: `costs.totals.costPerNote`, `costs.totals.variableCost`, `costs.totals.missingRates`.
   - Status kuota: hitung dari `quota.items`: `exceeded` (level `EXCEEDED`), `warning` (level `WARNING`), `noPlan` (`plan === null`), `total`.
   - Pendapatan: baris bulan `month` dari `revenue(month, month).months[0]`: `mrr`, `payingTenants`, `logoChurn`, `nrr`.
3. **Pelanggan berbayar dan MRR.** Untuk bulan m, tanggal acuan adalah hari ini (bulan berjalan) atau hari terakhir bulan, sama seperti `platform_quota_rows` di 053. Langganan berjalan sebuah pabrik dicari dengan aturan jendela tanggal 053: status `TRIAL`/`ACTIVE`, atau `ENDED` dengan `ends_on`; `starts_on <= ref`; `ends_on IS NULL OR ends_on >= ref`; jika ada beberapa, `created_at` terbaru menang. Pabrik **berbayar** jika baris itu berstatus bukan `TRIAL`, pabriknya aktif, dan tenantnya aktif. MRR(m) adalah jumlah `plans.monthly_price` dari pabrik berbayar. Tenant berbayar adalah tenant yang punya setidaknya satu pabrik berbayar.
   - Batasan yang diketahui: baris `TRIAL` yang kemudian ditutup oleh pergantian paket berstatus `ENDED`, sehingga terhitung berbayar untuk jendela lamanya. Tulis komentar `shortcut:` di fungsi dan catat di dokumentasi.
4. **Logo churn(m)** = jumlah tenant yang berbayar di m−1 tetapi tidak di m, dibagi jumlah tenant berbayar di m−1. Nilai `null` jika penyebutnya 0.
5. **NRR(m)** = MRR di bulan m dari tenant yang berbayar di m−1, dibagi MRR di m−1 dari tenant yang sama. Nilai `null` jika penyebutnya 0. Tenant baru di bulan m tidak ikut dihitung.
6. **Margin kotor per tenant** (untuk bulan `to`):
   - `invoiced` = jumlah `invoices.amount` berstatus `ISSUED` atau `PAID` untuk `period = to`.
   - `variableCost` = jumlah `variableCost` item `platform_costs(NULL, to)` milik tenant itu. Fungsi yang dipakai sama dengan layar Biaya.
   - `grossMargin = invoiced − variableCost`.
   - Satu baris per tenant yang punya MRR, tagihan, atau biaya bulan itu.
7. **Format uang.** Semua uang dikirim sebagai string desimal (`numeric::text`), seperti respons Biaya. Rasio dikirim sebagai number 0..1 atau `null`.
8. **`GET /platform/metrics/revenue?from&to`** menerima bulan `YYYY-MM`, divalidasi `parseMonth`. Default `to` = bulan ini dan `from` = 11 bulan sebelum `to`. Jika `from > to` atau rentangnya lebih dari 24 bulan, kembalikan 400 `Rentang bulan tidak valid.`
9. **Akses.** Kedua endpoint memakai `@PlatformOnly('overview')`; modul `overview` sudah ada di `PLATFORM_ROLE_MODULES`. Respons GET biasa, tanpa audit.
10. **Halaman depan.** Rute admin default (hash kosong atau tidak dikenal) menjadi `overview`, bukan `tenants` lagi.
11. **Definisi tertulis.** Teks definisi MRR, logo churn, NRR, dan margin kotor diekspor sekali dari `apps/admin/src/pages/revenue-definitions.ts`. Teks itu dipakai sebagai tooltip (`title`) di Overview dan Pendapatan. Kalimat yang sama ditulis di `docs/admin-dashboard.md`. Kedua layar menampilkan catatan: `Angka pendapatan belum bermakna selama tenant masih sedikit.`

## Global Constraints

- Migrasi baru adalah `apps/api/migrations/055_platform_revenue.sql`. Migrasi 047–054 tidak boleh diubah.
- Aturan fungsi:
  - Fungsi ditulis `SECURITY DEFINER SET search_path=pg_catalog,pg_temp`, dan semua nama objek ditulis lengkap dengan schema.
  - `REVOKE ALL … FROM PUBLIC, anon, authenticated`.
  - `GRANT EXECUTE … TO sobatnira_app` di dalam blok `DO` yang memeriksa `to_regrole`, juga ditambahkan ke `apps/api/scripts/database-runtime-grants.sql`.
- Zona waktu bulan: `Asia/Jakarta`.
- Tes DB hanya pada PostgreSQL loopback yang bisa dibuang (`DATABASE_URL` ke 127.0.0.1/localhost), dengan pola `BEGIN` lalu rollback seperti `platform-plans-routes-database.test.cjs`.
- Teks UI dan pesan error berbahasa Indonesia. Tidak ada dependensi baru. Grafik, jika dipakai, memakai `echarts` lewat `import('echarts')` seperti `AdoptionPage`.
- Build admin tidak boleh mengandung string `service_role`.

## Review Focus

1. **Bulan berjalan versus bulan lalu.** Untuk bulan berjalan, tanggal acuan adalah hari ini, sehingga pergantian paket yang bertanggal di masa depan belum terlihat. Bulan lalu memakai hari terakhir bulannya. Ini diuji di Task 1 (`revenue uses today as reference for the current month`).
2. **Periode tanpa data.** Tanpa tenant, tagihan, atau nota, overview harus menampilkan 0 atau `—`, bukan error atau `NaN%`. Rasio `null` tampil sebagai `—`. Diuji di Task 2 (overview kosong) dan Task 4 (`formatRatio(null)`).
3. **Pabrik atau tenant di-suspend.** Pabrik atau tenant yang di-suspend tidak dihitung berbayar dan menaikkan churn jika itu satu-satunya pabrik berbayar tenant tersebut. Diuji di Task 1.
4. **Tautan kartu membawa periode yang salah.** Kartu harus membuka layar detail dengan rentang dan bulan yang sama dengan overview. Diuji di Task 3 (route query) dan Task 4 (`overviewLinks`).
5. **Overview tidak sama dengan layar detail.** Diuji di Task 2 lewat HTTP: angka overview dibandingkan dengan respons endpoint detail untuk periode yang sama.

---

### Task 1: Migrasi 055 `platform_revenue`

**Files:**
- Create: `apps/api/migrations/055_platform_revenue.sql`
- Modify: `apps/api/scripts/database-runtime-grants.sql` (tambahkan `sobatnira.platform_revenue(date,date)` ke daftar GRANT platform)
- Test: `apps/api/test/integration/platform-revenue-database.test.cjs`

**Interfaces:**
- Produces: `sobatnira.platform_revenue(p_from date, p_to date) RETURNS jsonb`. Kedua argumen boleh tanggal mana saja di dalam bulannya dan dinormalisasi dengan `date_trunc('month', …)`. Bentuk respons:
  ```
  { "currency": "IDR",
    "months": [ { "month": "YYYY-MM", "mrr": "0.00", "payingTenants": 0, "churnedTenants": 0,
                  "logoChurn": number|null, "nrr": number|null } ],          // urut naik dari p_from s.d. p_to
    "tenants": [ { "tenantId", "tenantName", "mrr": "…", "invoiced": "…", "variableCost": "…", "grossMargin": "…" } ] } // bulan p_to, urut tenantName
  ```
- Fungsi internal tanpa grant: `sobatnira.platform_paying_factories(p_month date) RETURNS TABLE(tenant_id uuid, factory_id uuid, monthly_price numeric)`. Fungsi ini mengikuti aturan langganan berjalan di Keputusan 3 dan diberi komentar "keep in step with platform_quota_rows (053)".

- [ ] **Step 1: Tulis tes DB yang gagal**

Ikuti pola setup `platform-plans-database.test.cjs`: `db.migrate()`, satu koneksi `BEGIN`, insert admin, tenant, pabrik, dan plan sintetis langsung lewat SQL. Buat plan A `monthly_price 100000` dan plan B `250000`. Bulan uji 2025-01 sampai 2025-03 (bulan lampau, tanggal acuan = hari terakhir).
  - `revenue counts paid subscriptions per month`:
    - Data: tenant T1 berbayar plan A sejak 2025-01-01, tenant T2 berbayar plan B sejak 2025-02-10, tenant T3 TRIAL plan A.
    - `months` 2025-01: `mrr "100000.00"`, `payingTenants 1`.
    - `months` 2025-02: `mrr "350000.00"`, `payingTenants 2`, `logoChurn 0`, `nrr 1`.
    - `logoChurn` dan `nrr` untuk 2025-01 bernilai `null` (Desember tanpa pelanggan berbayar).
  - `revenue churn and NRR follow ended and switched subscriptions`:
    - Data: T1 berganti ke plan B mulai 2025-03-01 (baris lama `ENDED`, `ends_on 2025-02-28`), lalu T2 berakhir dengan `ends_on 2025-02-28` tanpa pengganti.
    - Hasil 2025-03: `payingTenants 1`, `churnedTenants 1`, `logoChurn 0.5`.
    - NRR 2025-03 = `250000/350000`, dicek dengan `Math.abs(nrr - 0.7142857) < 1e-6`.
  - `revenue excludes suspended factories and tenants`: tenant aktif dengan pabrik `is_active=false` tidak ikut `payingTenants`.
  - `revenue uses today as reference for the current month`:
    - Data: langganan berbayar dengan `starts_on` = besok (zona Jakarta).
    - Bulan berjalan tidak menghitungnya. Jika besok sudah jatuh di bulan berikutnya, pakai `starts_on` hari ini + `ends_on` kemarin, lalu periksa bahwa langganan itu juga tidak terhitung.
  - `revenue tenant margin uses issued and paid invoices minus platform_costs`:
    - Data: tagihan T1 untuk 2025-03: `PAID 300000`, `ISSUED 50000`, `DRAFT 999`, `VOID 777`.
    - Isi `cost_rates` dan `usage_events` sehingga `platform_costs(NULL,'2025-03-01')` memberi `variableCost` T1 = 12000.
    - Hasil: `invoiced "350000.00"`, `variableCost` sama dengan nilai dari `platform_costs` (bandingkan sebagai angka), `grossMargin` = 338000.
  - `revenue function is not callable by client roles`: `has_function_privilege('anon', 'sobatnira.platform_revenue(date,date)', 'EXECUTE')` dan `authenticated` bernilai false.

- [ ] **Step 2: Jalankan tes, harus gagal**

Run: `cd apps/api && npm run build && node --test test/integration/platform-revenue-database.test.cjs`
Expected: FAIL dengan `function sobatnira.platform_revenue(...) does not exist`.

- [ ] **Step 3: Tulis migrasi 055**

Bangun `months` dengan `generate_series`. Per bulan, tentukan `paying` (dari `platform_paying_factories`) dan `prev` (bulan sebelumnya), lalu hitung angka sesuai Keputusan 3–6. Isi `tenants` diambil dari `jsonb_array_elements(sobatnira.platform_costs(NULL, p_to)->'items')` yang di-group per `tenantId`. Uang di-cast ke `numeric(18,2)::text`.

- [ ] **Step 4: Jalankan tes, harus lulus**

Run: `cd apps/api && npm run build && node --test test/integration/platform-revenue-database.test.cjs`
Expected: semua lulus. Jalankan juga `node --test test/integration/platform-plans-database.test.cjs` untuk memastikan tidak ada regresi.

- [ ] **Step 5: Commit**

```bash
git add apps/api/migrations/055_platform_revenue.sql apps/api/scripts/database-runtime-grants.sql apps/api/test/integration/platform-revenue-database.test.cjs
git commit -m "feat(api): tambah fungsi pendapatan platform"
```

### Task 2: Endpoint overview dan pendapatan

**Files:**
- Modify: `apps/api/src/platform/platform-query.ts` (tambah `monthDays`, `parseMonthRange`)
- Create: `apps/api/src/platform/platform-overview.controller.ts`
- Create: `apps/api/src/platform/platform-revenue.repository.ts`
- Modify: `apps/api/src/platform/platform.module.ts` (daftarkan controller dan repository)
- Test: `apps/api/test/platform-overview.test.cjs` (unit), `apps/api/test/integration/platform-overview-routes-database.test.cjs`

**Interfaces:**
- Consumes:
  - Task 1: `sobatnira.platform_revenue(date,date)`.
  - Repository yang sudah ada:
    - `PlatformReadRepository.adoption(range)` dan `.aiQuality(range, null)`.
    - `PlatformCostsRepository.costs(null, month: Date)`.
    - `PlatformPlansRepository.quota(month: string)`; periksa format argumen `month` di `platform-plans.controller.ts` dan pakai format yang sama.
- Produces:
  - `monthDays(month: Date): { from: string; to: string }`. Mengembalikan hari pertama dan terakhir bulan itu dalam format `YYYY-MM-DD`.
  - `parseMonthRange(from?: string, to?: string, now?: Date): { from: Date; to: Date }`. Mengikuti Keputusan 8.
  - `PlatformRevenueRepository.revenue(from: Date, to: Date): Promise<Revenue>`.
  - `GET /platform/metrics/revenue?from&to` → `{ from: 'YYYY-MM', to: 'YYYY-MM', ...platform_revenue }`.
  - `GET /platform/overview?month`, dengan respons:
    ```
    { month: 'YYYY-MM', from: 'YYYY-MM-DD', to: 'YYYY-MM-DD',
      weeklyActiveFactories: number, approvedNotes: number, approvedWithoutCorrection: number,
      noCorrectionShare: number|null,
      variableCost: string, costPerNote: string|null, missingRates: string[],
      quota: { exceeded: number, warning: number, noPlan: number, total: number },
      revenue: { mrr: string, payingTenants: number, logoChurn: number|null, nrr: number|null } }
    ```

- [ ] **Step 1: Tulis tes unit yang gagal** (`test/platform-overview.test.cjs`, memakai `dist`)
  - `monthDays covers the whole Jakarta month`:
    - `monthDays(new Date(Date.UTC(2025,1,1)))` → `{from:'2025-02-01', to:'2025-02-28'}`.
    - Tahun kabisat 2024-02 → `to '2024-02-29'`.
  - `parseMonthRange defaults to the last 12 months`:
    - Dengan `now = 2026-12-13`, `from` adalah 2026-01 dan `to` adalah 2026-12.
    - Jika `from > to` atau rentangnya 25 bulan, error `BadRequestException` dengan pesan `Rentang bulan tidak valid.`
  - `overview takes every number from the detail repositories`:
    - Buat controller dengan repository palsu yang mencatat argumen.
    - Periksa bahwa `adoption` dan `aiQuality` menerima range yang sama dengan `parseRange('2025-02-01','2025-02-28')`.
    - Periksa bahwa `costs` menerima `(null, bulan)`, dan `revenue` menerima `(bulan, bulan)`.
    - Periksa pemetaan field sesuai Keputusan 2, termasuk `noCorrectionShare` = 0.75 untuk `approved 4` dan `approvedWithoutCorrection 3`.
    - Periksa hitungan `quota`: item dengan level `EXCEEDED`, `WARNING`, `null`, dan `plan:null` menghasilkan `{exceeded:1, warning:1, noPlan:1, total:3}`.
  - `overview handles an empty month`: `approved 0` → `noCorrectionShare null`; `quota.items []` → semua hitungan 0.
  - `overview routes are platform-only GETs`: metadata `@PlatformOnly('overview')` ada pada kedua handler. Periksa dengan cara yang dipakai tes metadata di `test/support.test.cjs`.

- [ ] **Step 2: Jalankan tes, harus gagal**

Run: `cd apps/api && npm test`
Expected: tes baru FAIL dengan modul atau fungsi tidak ditemukan.

- [ ] **Step 3: Implementasikan helper, repository, dan controller**

Controller menjalankan kelima panggilan repository secara paralel dengan `Promise.all`. Setiap angka diambil apa adanya dari hasil repository, tanpa hitung ulang selain `noCorrectionShare` dan hitungan kuota.

- [ ] **Step 4: Jalankan tes unit, harus lulus**

Run: `cd apps/api && npm test`
Expected: 0 fail.

- [ ] **Step 5: Tulis tes rute DB** (`platform-overview-routes-database.test.cjs`, pola server auth palsu dari `platform-plans-routes-database.test.cjs`)
  - `overview numbers equal the detail endpoints for the same month`:
    - Data: tenant, pabrik, plan, langganan berbayar, satu tagihan `PAID`, dan satu `usage_events NOTE_APPROVED` di bulan lalu.
    - Panggil `GET /platform/overview?month=<bulan lalu>` lalu `GET /platform/metrics/ai-quality?from&to` (pakai `from`/`to` dari respons overview), `GET /platform/costs?month`, `GET /platform/quota?month`, `GET /platform/metrics/revenue?from=<m>&to=<m>`, dan `GET /platform/metrics/adoption?from&to`.
    - Periksa dengan `assert.deepEqual` bahwa setiap field overview sama dengan field sumbernya.
  - `revenue rejects bad month ranges`: `?from=2025-05&to=2025-01` memberi 400.
  - `overview requires a platform admin`: token tanpa baris `platform_admins` memberi 403.

- [ ] **Step 6: Jalankan tes rute, harus lulus**

Run: `cd apps/api && npm run build && node --test test/integration/platform-overview-routes-database.test.cjs`
Expected: semua lulus.

- [ ] **Step 7: Commit**

```bash
git add apps/api/src/platform apps/api/test/platform-overview.test.cjs apps/api/test/integration/platform-overview-routes-database.test.cjs
git commit -m "feat(api): tambah endpoint overview dan pendapatan"
```

### Task 3: Rute admin membawa periode

**Files:**
- Modify: `apps/admin/src/routes.ts`, `apps/admin/src/routes.test.ts`
- Modify: `apps/admin/src/pages/AdoptionPage.tsx`, `AiQualityPage.tsx`, `CostsPage.tsx`, `QuotaPage.tsx` (state awal diambil dari query rute)
- Modify: `apps/admin/src/App.tsx` (case `overview` dan `revenue` merender placeholder sampai Task 4; boleh langsung memakai komponen Task 4 jika dikerjakan bersamaan)

**Interfaces:**
- Produces:
  - `Route` ditambah `{ name: 'overview' }` dan `{ name: 'revenue' }`.
  - `parseRoute(hash)` mengabaikan bagian `?…`, dan default-nya `{ name: 'overview' }`.
  - `routeQuery(hash: string): Record<string, string>` membaca query setelah `?` dengan `URLSearchParams`.
  - `routeHref(route, query?: Record<string, string>)` menambahkan `?` + `URLSearchParams` jika `query` tidak kosong.
  - `useRouteQuery(): Record<string,string>`.
  - `NAV_AREAS`: area pertama `{ label: 'Ringkasan', items: [{ module: 'overview', route: {name:'overview'}, label: 'Overview' }] }`. `{ module: 'overview', route: {name:'revenue'}, label: 'Pendapatan' }` ditambahkan di awal area Bisnis.
  - Halaman detail memakai nilai query sebagai state awal. Adopsi dan AI quality memakai `from`/`to` jika keduanya ada dan cocok dengan `^\d{4}-\d{2}-\d{2}$`; selain itu `presetRange(30)`. Biaya dan Kuota memakai `month` jika cocok dengan `^\d{4}-\d{2}$`; selain itu `currentMonth()`.

- [ ] **Step 1: Tulis tes yang gagal** (`routes.test.ts`)
  - `parseRoute('')` dan `parseRoute('#/unknown')` → `{ name: 'overview' }`.
  - `parseRoute('#/costs?month=2025-02')` → `{ name: 'costs' }`.
  - `routeQuery('#/ai-quality?from=2025-02-01&to=2025-02-28')` → `{ from: '2025-02-01', to: '2025-02-28' }`.
  - `routeHref({name:'costs'}, {month:'2025-02'})` → `'#/costs?month=2025-02'`; `routeHref({name:'costs'})` → `'#/costs'`.
  - `visible(['overview'])` → `['Overview', 'Pendapatan']`.
  - Ubah ekspektasi tes lama yang mengharapkan fallback `tenants` menjadi `overview`.

- [ ] **Step 2: Jalankan tes, harus gagal**

Run: `cd apps/admin && npm test`
Expected: FAIL pada ekspektasi yang baru.

- [ ] **Step 3: Implementasikan rute dan state awal halaman**

Ekspor pembaca state awal yang murni agar bisa diuji: `initialRange(query): DateRange` di `components/RangePicker.tsx` dan `initialMonth(query): string` di modul tempat `currentMonth` didefinisikan sekarang. Tambahkan tesnya ke file tes yang sesuai:
  - query valid dipakai;
  - query `from=bad` jatuh ke default.

- [ ] **Step 4: Jalankan tes dan build**

Run: `cd apps/admin && npm test && npm run build`
Expected: semua lulus dan build sukses.

- [ ] **Step 5: Commit**

```bash
git add apps/admin/src
git commit -m "feat(admin): rute membawa periode dan halaman depan overview"
```

### Task 4: Layar Overview dan Pendapatan, beserta dokumentasi

**Files:**
- Create: `apps/admin/src/pages/revenue-definitions.ts`
- Create: `apps/admin/src/pages/OverviewPage.tsx`
- Create: `apps/admin/src/pages/RevenuePage.tsx`
- Test: `apps/admin/src/pages/OverviewPage.test.ts`
- Modify: `apps/admin/src/api/types.ts` (`Overview`, `Revenue`, `RevenueMonth`, `RevenueTenant` sesuai bentuk Task 1–2)
- Modify: `apps/admin/src/App.tsx` (render kedua halaman)
- Modify: `docs/admin-dashboard.md` (bagian "Overview BI (Fase 5)": endpoint, sumber tiap kartu, definisi MRR, logo churn, NRR, dan margin kotor yang sama dengan `revenue-definitions.ts`, batasan TRIAL→ENDED, urutan rilis 055 → grants → API → admin)
- Modify: `docs/superpowers/plans/2026-12-10-superadmin-master-plan.md` (Fase 5 ditandai selesai dengan catatan penyelesaian dan penyimpangan)

**Interfaces:**
- Consumes: tipe respons Task 2; `routeHref(route, query)`, `useRouteQuery()`, `initialMonth(query)` dari Task 3. Tautan kartu memakai `from`/`to`/`month` dari respons overview, bukan hitungan ulang di klien.
- Produces:
  - `DEFINITIONS: Record<'mrr'|'logoChurn'|'nrr'|'grossMargin'|'weeklyActive', string>` dan `SMALL_SAMPLE_NOTE = 'Angka pendapatan belum bermakna selama tenant masih sedikit.'`.
  - `formatRatio(v: number|null): string` → persen 1 desimal, `'—'` untuk `null`.
  - `overviewLinks(o: Overview): Record<'adoption'|'aiQuality'|'costs'|'quota'|'revenue', string>`.

- [ ] **Step 1: Tulis tes yang gagal** (`OverviewPage.test.ts`)
  - `formatRatio(0.75)` → `'75,0%'` (locale `id-ID`), `formatRatio(null)` → `'—'`.
  - Untuk overview `{month:'2025-02', from:'2025-02-01', to:'2025-02-28', …}`, `overviewLinks` menghasilkan:
    - `adoption: '#/adoption?from=2025-02-01&to=2025-02-28'`, dan `aiQuality` dengan query yang sama;
    - `costs: '#/costs?month=2025-02'`, `quota: '#/quota?month=2025-02'`;
    - `revenue: '#/revenue?from=2025-02&to=2025-02'`.
  - Setiap key `DEFINITIONS` berisi kalimat tidak kosong, dan `DEFINITIONS.nrr` mengandung `bulan sebelumnya`.

- [ ] **Step 2: Jalankan tes, harus gagal**

Run: `cd apps/admin && npm test`
Expected: FAIL karena modul belum ada.

- [ ] **Step 3: Implementasikan definisi, helper, dan kedua halaman**
  - **OverviewPage**:
    - `<input type="month">` dengan state awal dari `initialMonth(useRouteQuery())`.
    - Kartu-kartu berupa `<a href={overviewLinks(...)}>`. Kartu yang memakai definisi diberi `title` dari `DEFINITIONS`, dan di bawah kartu pendapatan ditampilkan `SMALL_SAMPLE_NOTE`.
    - Kartu biaya menampilkan `missingRates` jika tidak kosong, dengan teks `Tarif belum diisi: …`.
    - Query: `['overview', month, token]`.
  - **RevenuePage**:
    - Dua `<input type="month">` (`from`, `to`) dengan state awal dari query (Task 3), atau 12 bulan terakhir.
    - Tabel bulan (`DataTable`, `csvName` `pendapatan-<from>-<to>.csv`) dan tabel margin per tenant untuk bulan `to`.
    - Header kolom diberi `title` dari `DEFINITIONS`, dan halaman menampilkan `SMALL_SAMPLE_NOTE`.
    - Grafik MRR per bulan memakai `echarts` jika polanya mudah disalin dari `AdoptionPage`; jika tidak, tabel saja.

- [ ] **Step 4: Jalankan tes, build, dan cek `service_role`**

Run: `cd apps/admin && npm test && npm run build && ! grep -r service_role dist`
Expected: semua lulus, build sukses, dan grep tidak menemukan apa-apa.

- [ ] **Step 5: Tulis dokumentasi**

Isi bagian dokumentasi sesuai daftar Files di atas. Kalimat definisi harus sama persis dengan `revenue-definitions.ts`.

- [ ] **Step 6: Commit**

```bash
git add apps/admin/src docs/admin-dashboard.md docs/superpowers/plans/2026-12-10-superadmin-master-plan.md
git commit -m "feat(admin): layar overview dan pendapatan"
```
