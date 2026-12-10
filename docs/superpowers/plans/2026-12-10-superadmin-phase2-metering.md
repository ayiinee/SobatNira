# Superadmin Fase 2 "Metering dan biaya" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Biaya variabel per nota disahkan dan per tenant per bulan terukur. Pemakaian (`usage_events`) tercatat idempoten dan bisa dilihat per pabrik per bulan. Tarif biaya bisa dikelola superadmin dengan audit.

**Architecture:** Migrasi 050 menambah `usage_events`, `cost_rates`, dan `usage_monthly`. Fungsi `platform_usage_capture` menyapu tabel sumber (`document_approvals`, `document_submissions`, `extraction_attempts`, `report_exports`, `whatsapp_messages`, `whatsapp_notices`, `media_assets`) dan menulis event dengan `ON CONFLICT (idempotency_key) DO NOTHING`. Job NestJS menjalankannya setiap 10 menit dan merekap `usage_monthly`. Migrasi 051 menambah fungsi baca pemakaian, biaya, dan tarif, serta fungsi ubah tarif yang mencatat audit di transaksi yang sama. NestJS membuka `GET /platform/usage`, `GET /platform/costs`, dan `GET/PUT /platform/cost-rates`. `apps/admin` menambah layar Operasional › Pemakaian dan Bisnis › Biaya.

**Tech Stack:** PostgreSQL (Supabase), NestJS, React 19 + Vite 8, TanStack Query 5, TanStack Table, ECharts (lazy), Vitest, `node:test`.

**Spec:** [PRD final dan rencana induk](2026-12-10-superadmin-master-plan.md), bagian "Fase 2. Metering dan biaya". Desain asal: [spec](../specs/2026-12-10-superadmin-dashboard-design.md).

## Keputusan rencana ini

Rencana induk mengizinkan penyesuaian nama dan cara selama perilaku dan kriteria terima tetap. Penyesuaian yang diambil:

1. **Pencatatan lewat penyapuan, bukan sisipan di tiap jalur.** Rencana induk menulis "dicatat di titik terjadinya, di transaksi yang sama". Rencana ini menurunkan event dari tabel sumber yang sudah ditulis di transaksi kejadian itu. Kunci idempotensinya diambil dari id baris sumber. Akibatnya:
   - Jalur intake, review, OCR, WhatsApp, dan laporan tidak diubah. Gagal tulis `usage_events` tidak mungkin menghentikan intake.
   - Backfill historis memakai fungsi yang sama dengan `p_since = NULL`.
   - Rekonsiliasi terhadap `document_approvals` terjadi otomatis setiap putaran.
   - Biayanya: event muncul paling lambat sekitar 10 menit setelah kejadian. Untuk metering bulanan ini dapat diterima.
2. **Kontrak `apps/ai` tidak berubah.** Envelope di `public.extraction_attempts` sudah memuat `processing.reread_attempts` (jumlah panggilan Gemini) dan `processing.token_usage.total_tokens`.
3. **Notifikasi `whatsapp_notices` tidak punya waktu kirim.** Waktu kejadiannya memakai `created_at`.
4. **Storage hanya mencakup foto (`media_assets`).** Snapshot diambil sekali per hari kalender Jakarta, dan tidak ada backfill historis. Ukuran PDF laporan tidak dihitung.
5. **Tarif dibiarkan kosong.** Tarif provider masih keputusan terbuka, jadi migrasi tidak mengisi tarif. Jenis yang belum bertarif ditampilkan sebagai "tarif belum diisi" dan tidak dihitung ke total biaya.
6. **Tarif tidak pernah ditimpa.** Satu baris per `(kind, effective_from)`, dan menyimpan ulang tanggal yang sama ditolak 409. Koreksi tarif dilakukan dengan baris bertanggal baru.

## Global Constraints

- Migrasi baru `050_usage_metering.sql` dan `051_platform_costs.sql` di `apps/api/migrations`. Tabel di skema `sobatnira`, `ENABLE ROW LEVEL SECURITY`, `REVOKE ALL ... FROM PUBLIC, anon, authenticated`.
- Fungsi baru: `LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp`, `STABLE` untuk baca dan `VOLATILE` untuk tulis. Semua nama tabel berkualifikasi skema. Tabel `public.*` (runner OCR) hanya disentuh lewat SQL dinamis yang dijaga `to_regclass(...) IS NOT NULL`, mengikuti pola 048/049.
- Setiap fungsi: `REVOKE ALL ON FUNCTION ... FROM PUBLIC,anon,authenticated`, lalu blok `DO` yang memberi `EXECUTE` ke `sobatnira_app` bila role ada. Signature yang sama ditambahkan ke `apps/api/scripts/database-runtime-grants.sql`.
- Nilai `kind`:
  - Kuota: `NOTE_APPROVED`, `AI_REPORT`.
  - Biaya: `PHOTO`, `OCR_PAGE`, `GEMINI_CALL`, `GEMINI_TOKENS`, `WHATSAPP_MESSAGE`, `STORAGE_GB_DAY`.
- Aturan event. Kolom: kind | kunci idempotensi | quantity | occurred_at | sumber.
  - `NOTE_APPROVED` | `note:<document_id>` | 1 | `MIN(approved_at)` per dokumen | `public.document_approvals` join `public.source_documents`.
  - `AI_REPORT` | `report:<export_id>` | 1 | `created_at` | `sobatnira.report_exports` dengan `delivery_target IS NOT NULL`.
  - `PHOTO` | `photo:<submission_id>` | 1 | `created_at` | `public.document_submissions`.
  - `OCR_PAGE` | `ocr:<attempt_id>` | 1 | `completed_at` | `public.extraction_attempts` dengan `envelope IS NOT NULL`.
  - `GEMINI_CALL` | `gemini:<attempt_id>` | `(envelope->'processing'->>'reread_attempts')::int` | `completed_at` | sama dengan `OCR_PAGE`. Hanya bila nilainya > 0.
  - `GEMINI_TOKENS` | `tokens:<attempt_id>` | `(envelope->'processing'->'token_usage'->>'total_tokens')::numeric` | `completed_at` | sama dengan `OCR_PAGE`. Hanya bila nilainya > 0.
  - `WHATSAPP_MESSAGE` | `wa:<message_id>` | 1 | `sent_at` | `sobatnira.whatsapp_messages` dengan `status='SENT'`.
  - `WHATSAPP_MESSAGE` | `notice:<notice_id>` | 1 | `created_at` | `public.whatsapp_notices` dengan `status='SENT'`.
  - `STORAGE_GB_DAY` | `storage:<factory_id>:<YYYY-MM-DD Jakarta>` | `SUM(size_bytes)/1e9` | `now()` | `public.media_assets` per pabrik, satu per hari.
- Pabrik dokumen = `public.source_documents.factory_id`. Tenant = `sobatnira.factories.tenant_id`. Event yang pabriknya tidak ada di `sobatnira.factories` dilewati.
- Bulan = `date_trunc('month', occurred_at AT TIME ZONE 'Asia/Jakarta')::date`. Query `month` berformat `YYYY-MM`. Defaultnya bulan berjalan Jakarta. Rentang yang sah dari `2024-01` sampai bulan berjalan. Selain itu 400 dengan pesan `Bulan tidak valid.`
- Mata uang hanya `IDR` (`CHECK (currency='IDR')`). `unit_cost numeric(18,6) >= 0`.
- Biaya event = `quantity × unit_cost` dari tarif dengan `effective_from` terbesar yang `<= (occurred_at AT TIME ZONE 'Asia/Jakarta')::date`. Event tanpa tarif berlaku tidak dihitung, dan kind-nya masuk `missingRates`.
- Biaya per nota = total biaya variabel ÷ jumlah `NOTE_APPROVED` pada lingkup dan bulan yang sama. Nilainya `null` bila tidak ada nota disahkan.
- Ubah tarif memanggil `sobatnira.record_platform_audit(actor, 'COST_RATE_SET', NULL, NULL, reason, metadata)` di fungsi yang sama (satu transaksi).
- Modul policy: `usage` untuk `GET /platform/usage`, `costs` untuk `/platform/costs` dan `/platform/cost-rates` (keduanya sudah ada di `PLATFORM_ROLE_MODULES`).
- Teks UI berbahasa Indonesia. Angka tanpa data ditampilkan `—`. Uang diformat `Rp` dengan locale id-ID.
- Verifikasi: `npm test` di `apps/api`; `npm test` dan `npm run build` di `apps/admin`. Tes database hanya di PostgreSQL loopback sekali pakai (PGlite atau CI), tidak pernah ke Supabase bersama.

## Review Focus

1. Dokumen yang disahkan, dikembalikan, lalu disahkan ulang tetap satu `NOTE_APPROVED`, di tanggal pengesahan pertama. Diuji di Task 1.
2. Pengesahan pukul 01:00 WIB tanggal 1 (18:00 UTC hari sebelumnya) masuk bulan Jakarta, bukan bulan UTC. Diuji di Task 1 dan Task 2.
3. Penyapuan diulang, putaran yang tumpang tindih, atau backfill penuh setelah putaran biasa tidak menggandakan event maupun rekap. Diuji di Task 1.
4. Tarif yang berubah di tengah bulan: event sebelum tanggal berlaku memakai tarif lama atau masuk `missingRates`, bukan tarif baru. Diuji di Task 2.
5. Tabel OCR belum ada, `usage_events` rusak, atau database tidak bisa dihubungi: job mencatat peringatan dan tidak pernah melempar error ke proses API. Jalur intake tidak menyentuh `usage_events`. Diuji di Task 1 dan Task 3.

---

### Task 1: Migrasi 050, tabel pemakaian, penyapuan, dan rekap

**Files:**
- Create: `apps/api/migrations/050_usage_metering.sql`
- Modify: `apps/api/scripts/database-runtime-grants.sql`
- Create: `apps/api/test/integration/usage-metering-database.test.cjs`

**Interfaces:**
- Produces (SQL, dipakai Task 2 dan Task 3):
  - `sobatnira.usage_events(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, tenant_id uuid NOT NULL, factory_id uuid NOT NULL, kind text NOT NULL CHECK (kind IN (<8 kind>)), quantity numeric NOT NULL CHECK (quantity >= 0), idempotency_key text NOT NULL UNIQUE, occurred_at timestamptz NOT NULL, source_ref jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT clock_timestamp())`. Indeks `(factory_id, occurred_at)`. `source_ref` hanya berisi id sumber, misalnya `{"documentId": ...}`, tidak pernah isi nota.
  - `sobatnira.cost_rates(kind text NOT NULL CHECK (kind IN (<6 kind biaya>)), unit_cost numeric(18,6) NOT NULL CHECK (unit_cost >= 0), currency text NOT NULL DEFAULT 'IDR' CHECK (currency='IDR'), effective_from date NOT NULL, created_by uuid REFERENCES sobatnira.platform_admins(user_id), created_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY (kind, effective_from))`.
  - `sobatnira.usage_monthly(tenant_id uuid NOT NULL, factory_id uuid NOT NULL, month date NOT NULL, kind text NOT NULL, quantity numeric NOT NULL, events int NOT NULL, refreshed_at timestamptz NOT NULL, PRIMARY KEY (factory_id, month, kind))`.
  - `sobatnira.platform_usage_capture(p_since timestamptz) RETURNS int`: jumlah event baru. `p_since NULL` berarti semua data (backfill). Selain itu hanya baris sumber dengan waktu `>= p_since`. Untuk `NOTE_APPROVED`, saringannya `MIN(approved_at) >= p_since`. Setiap sumber `public.*` dijaga `to_regclass`.
  - `sobatnira.platform_usage_rollup(p_since timestamptz) RETURNS int`: menghitung ulang `usage_monthly` untuk semua bulan `>= ` bulan Jakarta dari `p_since` (`NULL` = semua bulan). Caranya: hapus baris bulan-bulan itu, lalu sisipkan dari `usage_events`, dalam satu fungsi. Mengembalikan jumlah baris rekap.
  - Kedua fungsi memakai `pg_advisory_xact_lock(1397637710, 50)` agar putaran dari dua instance tidak saling bertabrakan.

- [ ] **Step 1: Tulis tes database yang gagal**

Ikuti pola `test/integration/platform-metrics-database.test.cjs`: transaksi yang di-rollback, fixture sintetis, dan skip bila `DATABASE_URL` tidak ada. Fixture: tenant T1, pabrik F1. Waktu dalam UTC:
- D1: dua submission (2026-11-03T03:00Z dan 2026-11-03T03:05Z). Disahkan dua kali: revisi r1 pada 2026-11-03T05:00Z dan revisi r2 pada 2026-11-20T05:00Z. Satu attempt A1 dengan envelope `{"processing":{"duration_ms":900,"reread_attempts":2,"token_usage":{"total_tokens":1500}}}`, `completed_at` 2026-11-03T03:10Z.
- D2: satu submission pada 2026-10-31T17:30Z. Disahkan pada 2026-10-31T18:00Z (2026-11-01 01:00 WIB). Satu attempt A2 dengan `envelope NULL` dan `error_code 'OCR_TIMEOUT'`.
- `report_exports`: R1 dengan `delivery_target` terisi, `created_at` 2026-11-05T02:00Z. R2 dengan `delivery_target NULL`.
- `whatsapp_messages`: M1 `SENT` dengan `sent_at` 2026-11-06T02:00Z, dan M2 `QUEUED`.
- `whatsapp_notices`: N1 `SENT` dengan `created_at` 2026-11-12T02:00Z, dan N2 `FAILED`.
- `media_assets` F1: satu aset per submission, `size_bytes` 500000000, 300000000, dan 200000000. Jumlahnya 1000000000, jadi `STORAGE_GB_DAY` = 1.
- `whatsapp_messages` butuh `whatsapp_links` milik F1.

```js
test('capture records each kind once with Jakarta months', async () => {
  const inserted = await one(`SELECT sobatnira.platform_usage_capture(NULL) AS n`);
  assert.ok(inserted.n >= 9);
  const byKind = await rows(`SELECT kind, count(*)::int AS events, sum(quantity)::float AS qty
    FROM sobatnira.usage_events WHERE factory_id=$1 GROUP BY kind ORDER BY kind`, [F1]);
  assert.deepEqual(byKind, [
    { kind: 'AI_REPORT', events: 1, qty: 1 }, { kind: 'GEMINI_CALL', events: 1, qty: 2 },
    { kind: 'GEMINI_TOKENS', events: 1, qty: 1500 }, { kind: 'NOTE_APPROVED', events: 2, qty: 2 },
    { kind: 'OCR_PAGE', events: 1, qty: 1 }, { kind: 'PHOTO', events: 3, qty: 3 },
    { kind: 'STORAGE_GB_DAY', events: 1, qty: 1 }, { kind: 'WHATSAPP_MESSAGE', events: 2, qty: 2 },
  ]);
  const d1 = await one(`SELECT occurred_at FROM sobatnira.usage_events WHERE idempotency_key=$1`, [`note:${D1}`]);
  assert.equal(d1.occurred_at.toISOString(), '2026-11-03T05:00:00.000Z');
});

test('capture and rollup are idempotent', async () => {
  await one(`SELECT sobatnira.platform_usage_capture(NULL)`);
  assert.equal((await one(`SELECT sobatnira.platform_usage_capture(NULL) AS n`)).n, 0);
  assert.equal((await one(`SELECT sobatnira.platform_usage_capture(now() - interval '2 days') AS n`)).n, 0);
  await one(`SELECT sobatnira.platform_usage_rollup(NULL)`);
  await one(`SELECT sobatnira.platform_usage_rollup(NULL)`);
  const notes = await rows(`SELECT month::text, quantity::float FROM sobatnira.usage_monthly
    WHERE factory_id=$1 AND kind='NOTE_APPROVED'`, [F1]);
  assert.deepEqual(notes, [{ month: '2026-11-01', quantity: 2 }]); // D2 jatuh di November WIB
});
```

Tambahkan juga:
- `capture survives missing OCR tables`: di dalam savepoint, rename `public.document_approvals`, `public.document_submissions`, `public.extraction_attempts`, `public.whatsapp_notices`, dan `public.media_assets`. `platform_usage_capture(NULL)` tidak melempar error dan tetap mencatat `AI_REPORT` dan `wa:<M1>`.
- `runtime role can capture, anon cannot`: `has_function_privilege('sobatnira_app', 'sobatnira.platform_usage_capture(timestamptz)', 'EXECUTE')` bernilai true bila role ada. Untuk `anon`, nilainya false.

- [ ] **Step 2: Jalankan tes dan pastikan gagal**

Run dari `apps/api`, dengan PGlite loopback dan `DATABASE_URL` mengarah ke sana: `npm run db:migrate && node --test --test-concurrency=1 test/integration/usage-metering-database.test.cjs`
Expected: FAIL, `function sobatnira.platform_usage_capture(unknown) does not exist`

- [ ] **Step 3: Tulis `050_usage_metering.sql` sesuai Interfaces dan Global Constraints, lalu tambah grant di `database-runtime-grants.sql`**

`platform_usage_capture` menjalankan satu `INSERT ... SELECT ... ON CONFLICT (idempotency_key) DO NOTHING` per sumber. Hasil `GET DIAGNOSTICS` dijumlahkan.

- [ ] **Step 4: Jalankan tes dan pastikan lulus**

Run: perintah Step 2, ditambah `node --test --test-concurrency=1 test/integration/platform-metrics-database.test.cjs`
Expected: PASS semua

- [ ] **Step 5: Commit**

```bash
git add apps/api/migrations/050_usage_metering.sql apps/api/scripts/database-runtime-grants.sql apps/api/test/integration/usage-metering-database.test.cjs
git commit -m "feat(api): add usage metering tables, capture and monthly rollup"
```

### Task 2: Migrasi 051, pemakaian, biaya, dan tarif

**Files:**
- Create: `apps/api/migrations/051_platform_costs.sql`
- Modify: `apps/api/scripts/database-runtime-grants.sql`
- Create: `apps/api/test/integration/platform-costs-database.test.cjs`

**Interfaces:**
- Consumes: tabel dan fungsi Task 1.
- Produces (SQL, dipakai Task 4):
  - `sobatnira.platform_usage(p_factory uuid, p_month date) RETURNS jsonb`, dibaca dari `usage_monthly`. `p_factory NULL` berarti semua pabrik. Bentuknya:
    `{ "capturedAt": <max usage_events.created_at | null>, "items": [{factoryId, factoryName, tenantId, tenantName, kind, quantity, events}], "trend": [{month:"YYYY-MM", kind, quantity}] }`
    - `items` diurutkan berdasarkan tenantName, factoryName, kind.
    - `trend` mencakup 6 bulan yang berakhir di `p_month`, dijumlah per bulan dan kind, dalam lingkup pabrik yang sama.
  - `sobatnira.platform_costs(p_tenant uuid, p_month date) RETURNS jsonb`, dihitung dari `usage_events` dan `cost_rates` per event. `p_tenant NULL` berarti semua tenant. Bentuknya:
    `{ "currency": "IDR", "items": [{tenantId, tenantName, factoryId, factoryName, approvedNotes, variableCost, costPerNote, byKind: [{kind, quantity, cost}], missingRates: [kind]}], "totals": {approvedNotes, variableCost, costPerNote, missingRates} }`
    - `byKind` hanya berisi 6 kind biaya. `cost` bernilai `null` bila tidak satu pun event kind itu punya tarif berlaku.
  - `sobatnira.platform_cost_rates() RETURNS TABLE(kind text, unit_cost numeric, currency text, effective_from date, created_at timestamptz, created_by_email text, current boolean)`, diurutkan `kind, effective_from DESC`. `current` = baris dengan `effective_from` terbesar yang `<= current_date` Jakarta untuk kind tersebut.
  - `sobatnira.platform_set_cost_rate(p_actor uuid, p_kind text, p_unit_cost numeric, p_effective_from date, p_reason text) RETURNS void`, `VOLATILE`.
    - Menyisipkan ke `cost_rates` (`created_by = p_actor`), lalu `record_platform_audit(p_actor, 'COST_RATE_SET', NULL, NULL, p_reason, jsonb_build_object('kind',p_kind,'unitCost',p_unit_cost::text,'effectiveFrom',p_effective_from))`.
    - Duplikat menimbulkan `unique_violation` (23505). Kind tidak sah menimbulkan `check_violation` (23514). Keduanya dibiarkan naik ke pemanggil.

- [ ] **Step 1: Tulis tes database yang gagal**

Fixture: sama dengan Task 1 (salin builder fixture-nya), lalu `platform_usage_capture(NULL)` dan `platform_usage_rollup(NULL)`. Tarif dipasang lewat `platform_set_cost_rate` dengan admin platform sintetis:
- `PHOTO` 100 sejak 2026-11-01.
- `GEMINI_TOKENS` 0.002 sejak 2026-11-01.
- `WHATSAPP_MESSAGE` 50 sejak 2026-11-10.

```js
test('costs apply the rate effective on each event date', async () => {
  const c = await json(`SELECT sobatnira.platform_costs($1, '2026-11-01') AS j`, [T1]);
  const f1 = c.items.find((i) => i.factoryId === F1);
  assert.equal(f1.approvedNotes, 2);
  assert.equal(Number(f1.variableCost), 353); // 3×100 + 1500×0.002 + N1 50; M1 (6 Nov) belum bertarif
  assert.equal(Number(f1.costPerNote), 176.5);
  assert.deepEqual(f1.missingRates.sort(), ['GEMINI_CALL', 'OCR_PAGE', 'WHATSAPP_MESSAGE']);
  assert.equal(f1.byKind.find((k) => k.kind === 'OCR_PAGE').cost, null);
});

test('usage reads the monthly rollup with a six-month trend', async () => {
  const u = await json(`SELECT sobatnira.platform_usage($1, '2026-11-01') AS j`, [F1]);
  assert.equal(u.items.find((i) => i.kind === 'NOTE_APPROVED').quantity, 2);
  assert.equal(u.trend.filter((t) => t.month === '2026-11' && t.kind === 'PHOTO')[0].quantity, 3);
  assert.ok(u.trend.every((t) => t.month >= '2026-06' && t.month <= '2026-11'));
  assert.ok(u.capturedAt);
});

test('rates keep history and audit every change', async () => {
  await assert.rejects(setRate('PHOTO', 120, '2026-11-01'), { code: '23505' });
  await assert.rejects(setRate('NOTE_APPROVED', 1, '2026-11-01'), { code: '23514' });
  const audit = await rows(`SELECT reason, metadata FROM sobatnira.platform_audit_events WHERE action='COST_RATE_SET'`);
  assert.equal(audit.length, 3);
  const photo = await rows(`SELECT unit_cost::float, current FROM sobatnira.platform_cost_rates() WHERE kind='PHOTO'`);
  assert.deepEqual(photo, [{ unit_cost: 100, current: true }]);
});
```

Panggilan yang diharapkan gagal dibungkus `SAVEPOINT` dan `ROLLBACK TO SAVEPOINT` agar transaksi tes tidak batal. `setRate(kind, cost, date)` adalah helper tes yang memanggil `platform_set_cost_rate` dengan alasan `'tes'`.

Tambahkan: bulan tanpa data (`2026-01-01`) menghasilkan `items` kosong, `totals.approvedNotes` 0, dan `totals.costPerNote` null. Tidak ada error pembagian nol.

- [ ] **Step 2: Jalankan dan pastikan gagal**

Run: `npm run db:migrate && node --test --test-concurrency=1 test/integration/platform-costs-database.test.cjs`
Expected: FAIL, fungsi `platform_costs` belum ada

- [ ] **Step 3: Tulis `051_platform_costs.sql` dan grant-nya**

Tarif per event dicari dengan `LEFT JOIN LATERAL (SELECT unit_cost FROM sobatnira.cost_rates r WHERE r.kind=e.kind AND r.effective_from <= (e.occurred_at AT TIME ZONE 'Asia/Jakarta')::date ORDER BY effective_from DESC LIMIT 1)`.

- [ ] **Step 4: Jalankan tes Task 1 dan Task 2, pastikan lulus**

- [ ] **Step 5: Commit**

```bash
git add apps/api/migrations/051_platform_costs.sql apps/api/scripts/database-runtime-grants.sql apps/api/test/integration/platform-costs-database.test.cjs
git commit -m "feat(api): add platform usage, cost and cost-rate functions"
```

### Task 3: Job penyapuan pemakaian

**Files:**
- Create: `apps/api/src/platform/usage-capture.service.ts`
- Modify: `apps/api/src/platform/platform.module.ts`
- Create: `apps/api/test/usage-capture.test.cjs`
- Modify: `apps/api/.env.example`

**Interfaces:**
- Consumes: `platform_usage_capture`, `platform_usage_rollup` (Task 1). `DatabaseService.transaction` dari `src/database/database.service.ts`.
- Produces: `UsageCaptureService` dengan method publik `tick(): Promise<{ captured: number; rolledUp: number } | null>`. Hasilnya `null` bila gagal.

Perilaku:
- `onModuleInit`: aktif hanya bila `process.env.USAGE_CAPTURE_ENABLED === 'true'`. Satu `tick()` langsung dijalankan, lalu `setInterval` 600_000 ms dengan `unref()`. Tick tidak tumpang tindih: pakai pola `this.running ??=` dari `src/storage/orphan-retention.ts`. `onModuleDestroy` menghentikan timer dan menunggu tick berjalan.
- `tick()`: satu transaksi.
  - `since` = `NULL` bila `NOT EXISTS (SELECT 1 FROM sobatnira.usage_events)`. Ini backfill pertama. Selain itu `now() - interval '2 days'`.
  - Panggil `platform_usage_capture(since)`, lalu `platform_usage_rollup(since)`.
  - Error ditangkap dan dicatat sebagai `logger.warn({ event: 'usage_capture_failed' })`, lalu kembalikan `null`. Error tidak pernah dilempar.
  - Bila berhasil dan `captured > 0`, catat `logger.log({ event: 'usage_capture', captured, rolledUp })`.

- [ ] **Step 1: Tulis tes unit yang gagal**

```js
test('tick swallows database failures', async () => {
  const service = new UsageCaptureService(fakeDb({ fail: new Error('relation "sobatnira.usage_events" does not exist') }));
  assert.equal(await service.tick(), null);
});

test('tick backfills when usage_events is empty and sweeps two days otherwise', async () => {
  const calls = []; // [{ text, values }]
  const service = new UsageCaptureService(fakeDb({ empty: true, calls }));
  await service.tick();
  const capture = calls.find((c) => /platform_usage_capture/.test(c.text));
  assert.equal(capture.values[0], null);
});

test('intake and review paths never touch usage_events', () => {
  for (const file of ['src/documents/intake.ts', 'src/documents/review.ts', 'src/documents/processing.ts']) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /usage_events/);
  }
});
```

Bentuk `fakeDb` disesuaikan dengan cara `DatabaseService.transaction` dipanggil. Lihat tes yang sudah memalsukan `DatabaseService`, misalnya `test/platform-read.test.cjs`.

- [ ] **Step 2: Jalankan dan pastikan gagal.** Run: `npm test`. Expected: FAIL, module `usage-capture.service` tidak ditemukan.

- [ ] **Step 3: Implementasikan `UsageCaptureService`, daftarkan di `PlatformModule`, dan tambahkan `USAGE_CAPTURE_ENABLED=false` beserta komentar satu baris ke `.env.example`**

- [ ] **Step 4: Jalankan `npm test`, pastikan lulus**

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/platform/usage-capture.service.ts apps/api/src/platform/platform.module.ts apps/api/test/usage-capture.test.cjs apps/api/.env.example
git commit -m "feat(api): sweep usage events every ten minutes"
```

### Task 4: Route pemakaian, biaya, dan tarif

**Files:**
- Create: `apps/api/src/platform/platform-costs.controller.ts`
- Create: `apps/api/src/platform/platform-costs.repository.ts`
- Modify: `apps/api/src/platform/platform-query.ts` (tambah `parseMonth`)
- Modify: `apps/api/src/platform/platform.types.ts` (tambah `COST_KINDS`, tipe respons)
- Modify: `apps/api/src/platform/platform.module.ts`
- Create: `apps/api/test/platform-costs.test.cjs`
- Create: `apps/api/test/integration/platform-costs-routes-database.test.cjs`

**Interfaces:**
- Consumes: fungsi Task 2. `@PlatformOnly`, `@CurrentPlatformAdmin()` dari `src/auth/auth.decorators.ts`. `parseUuid` dari `platform-query.ts`.
- Produces (HTTP, dipakai Task 5 dan Task 6):
  - `GET /platform/usage?factoryId&month` (`usage`): `{ month: "YYYY-MM", capturedAt, items, trend }`. Nilai `quantity` berupa number.
  - `GET /platform/costs?tenantId&month` (`costs`): `{ month, currency, items, totals }`. Nilai uang berupa string desimal dengan 2 angka di belakang koma, misalnya `"353.00"`, atau `null`.
  - `GET /platform/cost-rates` (`costs`): `{ items: [{ kind, unitCost: string, currency, effectiveFrom: "YYYY-MM-DD", createdAt, createdBy, current }] }`.
  - `PUT /platform/cost-rates` (`costs`), body `{ kind, unitCost, effectiveFrom, reason }`. Hasilnya 200 dengan `{ kind, unitCost, currency: "IDR", effectiveFrom }`.
  - `parseMonth(raw: unknown, now?: Date): Date`: tanggal 1 bulan itu, atau bulan berjalan Jakarta bila kosong. Melempar `BadRequestException('Bulan tidak valid.')`.

Validasi PUT. Kolom: input | kondisi | status | pesan.
- `kind` | tidak termasuk 6 kind biaya | 400 | `Jenis biaya tidak valid.`
- `unitCost` | bukan string yang cocok dengan `/^\d{1,12}(\.\d{1,6})?$/` | 400 | `Tarif tidak valid.`
- `effectiveFrom` | bukan tanggal `YYYY-MM-DD` yang ada | 400 | `Tanggal berlaku tidak valid.`
- `reason` | setelah trim panjangnya < 3 atau > 500 | 400 | `Alasan wajib diisi.`
- SQL 23505 | – | 409 | `Tarif untuk jenis dan tanggal itu sudah ada.`

- [ ] **Step 1: Tulis tes unit yang gagal** untuk `parseMonth`:
  - `'2026-11'` menghasilkan `2026-11-01`.
  - Nilai kosong menghasilkan bulan Jakarta dari `now` = `2026-11-30T17:30:00Z`, yaitu `2026-12-01`.
  - `'2026-13'`, `'2023-12'`, `'2026-1'`, dan bulan setelah bulan berjalan masing-masing melempar error.

  Tulis juga tes validasi PUT untuk tiap baris tabel di atas, dengan repository palsu.

- [ ] **Step 2: Tulis tes route database yang gagal** dengan pola `test/integration/platform-metrics-routes-database.test.cjs`:
  - `GET /platform/costs?month=2026-11` dengan token AAL2 superadmin menghasilkan 200, dengan `items[0].variableCost` berupa string.
  - `PUT /platform/cost-rates` yang valid menghasilkan 200 dan satu baris audit `COST_RATE_SET`.
  - PUT yang sama sekali lagi menghasilkan 409.
  - Sesi AAL1 menghasilkan 403.
  - Seluruh JSON respons tidak memuat kunci `extraction`, `envelope`, atau `phone_e164`.

- [ ] **Step 3: Implementasikan repository, controller, `parseMonth`, dan tipe-tipenya.** Kode 23505 dari driver `pg` dibaca dari `error.code`.

- [ ] **Step 4: Jalankan** `npm test` dan tes route di PGlite. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/platform apps/api/test/platform-costs.test.cjs apps/api/test/integration/platform-costs-routes-database.test.cjs
git commit -m "feat(api): expose usage, costs and cost-rate routes"
```

### Task 5: Halaman Operasional › Pemakaian

**Files:**
- Create: `apps/admin/src/pages/UsagePage.tsx`
- Modify: `apps/admin/src/api/types.ts` (tipe `Usage`, `Costs`, `CostRate`)
- Modify: `apps/admin/src/routes.ts` (route `usage`, `costs`, dan item `NAV_AREAS`)
- Modify: `apps/admin/src/App.tsx`
- Modify: `apps/admin/src/lib/format.ts` (`fmtMonth`, `fmtRupiah`)
- Modify: `apps/admin/src/lib/format.test.ts`, `apps/admin/src/routes.test.ts`

**Interfaces:**
- Consumes: `GET /platform/usage` (Task 4), `platformGet`, `DataTable`, `useRoute`/`routeHref` dari Fase 1.
- Produces:
  - Route `{ name: 'usage' }` di hash `#/usage` dan `{ name: 'costs' }` di hash `#/costs`.
  - `NAV_AREAS`: Operasional mendapat `{ module: 'usage', label: 'Pemakaian' }`, Bisnis mendapat `{ module: 'costs', label: 'Biaya' }`.
  - `fmtMonth('2026-11')` menghasilkan `'November 2026'`.
  - `fmtRupiah('353.00')` menghasilkan `'Rp353,00'` (`Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR' })`, tanda spasi dinormalisasi oleh tes).
  - `fmtRupiah(null)` menghasilkan `'—'`.

Isi halaman:
- Pemilih bulan (`<input type="month">`, default bulan berjalan) dan pemilih pabrik (semua atau satu pabrik, daftar dari `/platform/tenants`).
- Teks "Data terakhir disapu: <fmtDate(capturedAt)>". Bila `capturedAt` null atau lebih dari 30 menit lalu, teks tampil sebagai peringatan "Penyapuan pemakaian belum berjalan."
- Tabel per pabrik dengan satu kolom per kind dan label Indonesia: Nota disahkan, Laporan agen, Foto, Halaman OCR, Panggilan Gemini, Token Gemini, Pesan WhatsApp, Storage (GB-hari). Tabel bisa diekspor ke CSV.
- Grafik garis tren 6 bulan untuk Nota disahkan dan Foto (ECharts lazy, pola `AdoptionPage`).

- [ ] **Step 1: Tulis tes yang gagal** untuk `fmtMonth`, `fmtRupiah`, `parseRoute('#/usage')`, `parseRoute('#/costs')`, dan filter `NAV_AREAS` berdasarkan `modules` (`usage` terlihat hanya bila modulnya ada).
- [ ] **Step 2: Jalankan** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implementasikan.** Route `costs` sementara menampilkan judul placeholder; Task 6 mengisinya.
- [ ] **Step 4: Jalankan** `npm test && npm run build`. Expected: PASS, dan chunk `echarts` tetap terpisah.
- [ ] **Step 5: Commit**

```bash
git add apps/admin/src
git commit -m "feat(admin): add usage page"
```

### Task 6: Halaman Bisnis › Biaya dan pengelolaan tarif, plus dokumentasi

**Files:**
- Create: `apps/admin/src/pages/CostsPage.tsx`
- Modify: `apps/admin/src/api/client.ts` (tambah `platformSend`)
- Modify: `apps/admin/src/App.tsx`
- Create: `apps/admin/src/api/client.test.ts` (atau tambahkan ke tes client yang sudah ada)
- Modify: `docs/admin-dashboard.md`

**Interfaces:**
- Consumes: `GET /platform/costs`, `GET/PUT /platform/cost-rates` (Task 4), dan `fmtRupiah`/`fmtMonth` (Task 5).
- Produces: `platformSend<T>(method: 'PUT', path: string, token: string, body: unknown, baseUrl?: string): Promise<T>`. Pemetaan error mengikuti `platformGet`. Untuk 409, pesan `message` dari API ditampilkan.

Isi halaman:
- Pemilih bulan dan tenant.
- Kartu: total biaya variabel, nota disahkan, dan biaya per nota.
- Bila `totals.missingRates` tidak kosong, tampilkan peringatan "Tarif belum diisi: <label kind>. Biaya total belum lengkap."
- Tabel per tenant dan pabrik (nota, biaya, biaya per nota) yang bisa diekspor ke CSV.
- Bagian "Tarif":
  - Tabel riwayat tarif. Baris `current` ditandai "Berlaku".
  - Form tambah tarif: jenis (6 kind biaya), tarif per unit (Rp), tanggal berlaku, dan alasan.
  - Tombol "Simpan tarif" dengan konfirmasi `window.confirm` berisi ringkasan.
  - Setelah sukses, invalidasi query `cost-rates` dan `costs`.

Dokumentasi `docs/admin-dashboard.md`:
- Definisi setiap kind dan aturan idempotensinya (salin dari Global Constraints).
- Variabel `USAGE_CAPTURE_ENABLED=true` di environment API, ditambah catatan bahwa putaran pertama melakukan backfill penuh.
- Urutan deploy: migrasi 050–051, grant runtime, API dengan `USAGE_CAPTURE_ENABLED=true`, lalu admin.
- Keterbatasan: keterlambatan sekitar 10 menit, storage hanya foto tanpa histori, waktu notice memakai `created_at`, dan tarif kosong sampai keputusan tarif provider.

- [ ] **Step 1: Tulis tes yang gagal** untuk `platformSend`:
  - Mengirim `method: 'PUT'` dengan `Content-Type: application/json` dan header Bearer.
  - Respons 409 `{ message: 'Tarif untuk jenis dan tanggal itu sudah ada.' }` ditampilkan sebagai pesan itu lewat `apiErrorMessage`.
- [ ] **Step 2: Jalankan** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implementasikan halaman, `platformSend`, dan dokumentasi.** Jangan mengubah rencana induk; pengendali menandai Fase 2 selesai setelah merge.
- [ ] **Step 4: Jalankan** `npm test && npm run build` di `apps/admin` dan `npm test` di `apps/api`. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add apps/admin/src docs/admin-dashboard.md
git commit -m "feat(admin): add costs page and cost-rate management"
```

## Kriteria terima Fase 2 dan bukti

- Mengulang job, webhook, atau pengesahan yang sama tidak menggandakan `usage_events`: Task 1 (`capture and rollup are idempotent`). Webhook dan pengesahan ulang tidak menambah baris sumber baru dengan kunci baru.
- `NOTE_APPROVED` bulan berjalan sama dengan jumlah dokumen yang pertama kali disahkan di bulan itu: Task 1, termasuk kasus batas bulan WIB.
- Mematikan `usage_events` tidak menghentikan intake: jalur intake tidak menyentuh tabel itu (Task 3, tes statis), dan job menelan kegagalannya (Task 3).
- Kontrak `apps/ai` tidak berubah. Alur intake sintetis sampai `usage_events` diverifikasi di Task 1 dengan fixture envelope yang berbentuk seperti keluaran `apps/ai` (`processing.reread_attempts`, `processing.token_usage.total_tokens`).
- Setelah merge: terapkan 050–051 ke Supabase dengan pola yang sama seperti 048–049, set `USAGE_CAPTURE_ENABLED=true` di API, lalu cek bahwa `NOTE_APPROVED` per bulan cocok dengan `COUNT(DISTINCT document_id)` pengesahan pertama.
