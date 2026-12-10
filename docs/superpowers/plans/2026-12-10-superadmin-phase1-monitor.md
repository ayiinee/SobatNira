# Superadmin Fase 1 "Pantau" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Superadmin bisa melihat tenant, pabrik, user tenant, adopsi, kualitas AI/OCR, status sistem, dan log audit dari data yang sudah ada, tanpa aksi tulis.

**Architecture:** Migrasi 048 dan 049 menambah fungsi `plpgsql SECURITY DEFINER` di skema `sobatnira` yang hanya mengembalikan agregat dan identitas. NestJS memanggil fungsi itu lewat `PlatformReadRepository`, memvalidasi query string, dan membuka endpoint `GET /platform/*` di bawah policy `platform`. `apps/admin` menambah navigasi empat area dan halaman baca dengan tabel, kartu angka, dan ekspor CSV.

**Tech Stack:** PostgreSQL (Supabase), NestJS, React 19 + Vite 8, TanStack Query 5, TanStack Table, ECharts (dimuat lazy), Vitest 5, `node:test`.

**Spec:** [PRD final dan rencana induk](2026-12-10-superadmin-master-plan.md), bagian "Fase 1. Pantau". Desain asal: [spec](../specs/2026-12-10-superadmin-dashboard-design.md).

## Global Constraints

- Semua route baru `GET`, memakai `@PlatformOnly(<module>)`. Modul: `tenants`, `users`, `adoption`, `ai-quality`, `system`, `audit` (sudah ada di `PLATFORM_ROLE_MODULES`).
- Fungsi baru: skema `sobatnira`, `LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp`, nama tabel selalu berkualifikasi skema (`sobatnira.`, `public.`, `auth.`). `plpgsql` dipakai karena tabel OCR di `public` dibuat runner OCR dan bisa belum ada saat migrasi bisnis berjalan (preseden: migrasi 035).
- Setiap fungsi: `REVOKE ALL ... FROM PUBLIC,anon,authenticated`, lalu blok `DO` yang memberi `EXECUTE` ke `sobatnira_app` bila role ada (pola 047). Tambahkan signature yang sama ke `GRANT EXECUTE ... TO sobatnira_app` di `apps/api/scripts/database-runtime-grants.sql`.
- Tidak ada respons yang memuat `extraction`, `envelope`, isi nota, nomor telepon utuh, angka produksi, atau margin. Nomor operator ditampilkan sebagai `+62•••1234` (4 digit terakhir).
- Nota disahkan = baris `public.document_approvals`. "Pertama kali disahkan" = `MIN(approved_at)` per `document_id`. Pabrik nota = `public.source_documents.factory_id`. Data `intake_documents` tidak dipakai.
- Ekspor laporan lewat agen owner = `sobatnira.report_exports` dengan `delivery_target IS NOT NULL`.
- Latensi OCR = `(envelope->'processing'->>'duration_ms')::int`. Fallback Gemini = `(envelope->'processing'->>'reread_attempts')::int > 0`. Keduanya dari `public.extraction_attempts` dengan `envelope IS NOT NULL`. Gagal = `error_code IS NOT NULL`.
- Rentang tanggal: query `from` dan `to` berformat `YYYY-MM-DD`, batas hari Asia/Jakarta, `to` inklusif. Default 30 hari terakhir sampai hari ini. Maksimal 180 hari. Selain itu 400 dengan pesan `Rentang tanggal tidak valid.`
- Paginasi daftar: `limit` default 50, maksimal 100. `cursor` opak (base64url). Respons `{ items, nextCursor }`, `nextCursor` null di halaman terakhir.
- Ambang tersimpan di `sobatnira.platform_settings`: `inactive_factory_days` = 3, `photos_per_note_alarm` = 4, `stuck_job_minutes` = 15.
- Teks UI berbahasa Indonesia. Angka tanpa data ditampilkan `—`, bukan `0%` atau `NaN`.
- Verifikasi: `npm test` di `apps/api`; `npm test` dan `npm run build` di `apps/admin`. Tes database (`test/integration/*database.test.cjs`) hanya jalan di PostgreSQL loopback sekali pakai atau CI, tidak pernah ke Supabase bersama.

## Review Focus

1. Tenant tanpa pabrik, pabrik tanpa nota, atau rentang tanpa data: angka `null`/0, tidak error, tidak membagi nol. Diuji di Task 1 dan Task 2.
2. Dokumen yang dikembalikan lalu disahkan ulang dihitung sekali, di tanggal pengesahan pertamanya. Diuji di Task 2.
3. Rentang tanggal salah (`from` > `to`, > 180 hari, format salah, tanggal tidak ada seperti `2026-02-30`): 400. Diuji di Task 3.
4. Respons tidak membocorkan isi nota: tes menolak kunci `extraction`, `envelope`, `phone_e164` di seluruh JSON respons. Diuji di Task 3 dan Task 4.
5. Sel CSV berisi koma, kutip, baris baru, atau diawali `=`, `+`, `-`, `@`: di-escape dan dinetralkan. Diuji di Task 6.

---

### Task 1: Migrasi 048, read model tenant, user, audit, dan pengaturan

**Files:**
- Create: `apps/api/migrations/048_platform_read_model.sql`
- Modify: `apps/api/scripts/database-runtime-grants.sql:137`
- Modify: `.github/workflows/ci.yml:80` (tambah kolom `last_sign_in_at timestamptz` ke tabel stub `auth.users`)
- Create: `apps/api/test/integration/platform-read-database.test.cjs`

**Interfaces:**
- Produces (SQL, dipakai Task 3):
  - Tabel `sobatnira.platform_settings(key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid REFERENCES sobatnira.platform_admins(user_id))`, diisi tiga ambang di Global Constraints.
  - `sobatnira.platform_setting_int(p_key text) RETURNS int`
  - `sobatnira.platform_tenants(p_after_created timestamptz, p_after_id uuid, p_limit int) RETURNS TABLE(id uuid, name text, is_active boolean, created_at timestamptz, factories jsonb, last_approved_at timestamptz)`. Urut `created_at DESC, id DESC`. Cursor kosong bila kedua `p_after_*` null. `factories` = array `{id,name,isActive,lastApprovedAt}`, `[]` bila tidak ada.
  - `sobatnira.platform_tenant(p_id uuid) RETURNS TABLE(...)`: kolom sama dengan satu baris, ditambah `member_count int`.
  - `sobatnira.platform_factory_users(p_factory uuid) RETURNS TABLE(kind text, user_id uuid, display text, role text, is_active boolean, review_active boolean, last_activity_at timestamptz, mismatch boolean)`.
    - `kind='member'`: dari `factory_memberships` + `auth.users`. `display`=email, `last_activity_at`=`last_sign_in_at`, `review_active`=`public.review_memberships.active` (null bila tidak ada baris). `mismatch` = `is_active IS DISTINCT FROM COALESCE(review_active,false)` atau role review (`upper`) berbeda.
    - `kind='operator'`: dari `public.operator_contacts`. `user_id`=id kontak, `display`=`display_name || ' (' || mask || ')'` dengan mask `'+' || left(digits,2) || '•••' || right(phone,4)`, `role='operator'`, `last_activity_at`=MAX `public.whatsapp_inbound_messages.received_at`, `review_active` dan `mismatch` null/false.
    - Bila tabel `public.*` tidak ada (`to_regclass` null), bagian itu dilewati.
  - `sobatnira.platform_audit(p_tenant uuid, p_from timestamptz, p_to timestamptz, p_before_id bigint, p_limit int) RETURNS TABLE(id bigint, actor_email text, action text, target_tenant_id uuid, target_factory_id uuid, reason text, metadata jsonb, created_at timestamptz)`. Urut `id DESC`.
  - Semua `p_limit` dijepit ke 1..101 di dalam fungsi (101 agar pemanggil tahu ada halaman berikutnya).

- [ ] **Step 1: Tulis tes database yang gagal**

Pola fixture sama dengan `test/integration/platform-database.test.cjs` (loopback guard, satu transaksi, `ROLLBACK`). Bila `to_regclass('public.document_approvals')` null, jalankan `new Database().migrate()` dari `dist/documents/database` dulu (pola `batch-sources-database.test.cjs:8`).

```js
test('platform read model lists tenants, factory users and audit without content', async () => {
  // fixture: tenant A (2 pabrik: F1 punya 1 nota disahkan 2026-11-02, F2 tanpa nota), tenant B tanpa pabrik,
  // admin aktif di F1 dengan review_memberships aktif, owner aktif tanpa review_memberships, operator di F1.
  const tenants = await q('SELECT * FROM sobatnira.platform_tenants(NULL,NULL,50)');
  assert.deepEqual(tenants.map(t => t.name), ['B', 'A']); // created_at DESC
  assert.deepEqual(tenants[0].factories, []);
  assert.equal(tenants[0].last_approved_at, null);
  const f2 = tenants[1].factories.find(f => f.id === F2);
  assert.equal(f2.lastApprovedAt, null);
  assert.equal(new Date(tenants[1].last_approved_at).toISOString(), '2026-11-02T03:00:00.000Z');

  const page = await q('SELECT * FROM sobatnira.platform_tenants($1,$2,1)', [tenants[0].created_at, tenants[0].id]);
  assert.deepEqual(page.map(t => t.name), ['A']);

  const users = await q('SELECT * FROM sobatnira.platform_factory_users($1)', [F1]);
  const owner = users.find(u => u.role === 'owner');
  assert.equal(owner.mismatch, true);              // aktif di API, tidak ada akses review
  assert.equal(users.find(u => u.role === 'admin').mismatch, false);
  const op = users.find(u => u.kind === 'operator');
  assert.match(op.display, /\(\+62•••\d{4}\)$/);
  assert.ok(!JSON.stringify(users).includes(OPERATOR_PHONE));

  assert.equal((await q("SELECT sobatnira.platform_setting_int('inactive_factory_days') v"))[0].v, 3);

  // runtime role: hanya EXECUTE fungsi, tanpa hak tabel (pola platform-database.test.cjs)
  await asRuntimeRole(async () => {
    assert.equal((await q('SELECT count(*)::int n FROM sobatnira.platform_tenants(NULL,NULL,50)'))[0].n, 2);
    await assert.rejects(q('SELECT * FROM sobatnira.platform_settings'), e => e.code === '42501');
  });
});
```

- [ ] **Step 2: Jalankan dan pastikan gagal**

Run: `npm run build && node --test test/integration/platform-read-database.test.cjs` (dengan `DATABASE_URL` loopback, setelah `npm run db:migrate`)
Expected: FAIL, `function sobatnira.platform_tenants(...) does not exist`

- [ ] **Step 3: Tulis migrasi 048 sesuai Interfaces, lalu tambah grants dan kolom stub CI**

RLS aktif dan `REVOKE ALL` dari `PUBLIC,anon,authenticated` untuk `platform_settings`. Indeks: `CREATE INDEX IF NOT EXISTS` hanya bila tabel `public.document_approvals` ada (blok `DO`), pada `public.document_approvals(document_id, approved_at)`.

- [ ] **Step 4: Jalankan ulang tes**

Run: `npm run db:migrate && npm run build && node --test test/integration/platform-read-database.test.cjs`
Expected: PASS. `npm test` tetap 0 gagal.

- [ ] **Step 5: Commit**

```bash
git add apps/api/migrations/048_platform_read_model.sql apps/api/scripts/database-runtime-grants.sql .github/workflows/ci.yml apps/api/test/integration/platform-read-database.test.cjs
git commit -m "feat(api): add platform read model for tenants, users and audit"
```

### Task 2: Migrasi 049, metrik adopsi, kualitas AI, dan antrean

**Files:**
- Create: `apps/api/migrations/049_platform_metrics.sql`
- Modify: `apps/api/scripts/database-runtime-grants.sql`
- Create: `apps/api/test/integration/platform-metrics-database.test.cjs`

**Interfaces:**
- Consumes: `sobatnira.platform_setting_int` (Task 1).
- Produces (SQL, dipakai Task 4). `p_from`/`p_to` adalah `timestamptz` batas bawah inklusif dan atas eksklusif, dihitung pemanggil.
  - `sobatnira.platform_adoption(p_from timestamptz, p_to timestamptz) RETURNS jsonb`:
    ```
    { weeklyActiveFactories: int,             -- pabrik aktif dgn ≥1 approval di [now()-7 hari, now())
      factories: [{ factoryId, factoryName, tenantId, tenantName,
                    photos, drafts, revisedByAdmin, approved,       -- funnel dalam rentang
                    medianMinutesToApprove: number|null,
                    agentReports, totalReports, ownerAgentSessions,
                    activationDays: number|null,                    -- tenant.created_at → approval pertama tenant
                    lastApprovedAt, inactive: boolean }] }
    ```
    - `photos` = `document_submissions` dibuat dalam rentang, pabrik via `source_documents`.
    - `drafts` = `document_revisions` dalam rentang dengan `extraction IS NOT NULL`.
    - `approved` = dokumen yang `MIN(approved_at)`-nya dalam rentang.
    - `revisedByAdmin` = dari `approved`, yang revisi tersahkannya punya ≥1 field `ADMIN_CORRECTION` (pakai `platform_corrected_fields`).
    - `medianMinutesToApprove` = `percentile_cont(0.5)` dari (approval pertama − `MIN(document_submissions.created_at)` dokumen itu), untuk dokumen `approved`.
    - `ownerAgentSessions` = `owner_agent_sessions.bound_at` dalam rentang.
    - `inactive` = pabrik aktif yang `lastApprovedAt` null atau lebih tua dari `inactive_factory_days`.
  - `sobatnira.platform_corrected_fields(p_extraction jsonb) RETURNS TABLE(path text, source text)`: telusuri jsonb rekursif (`jsonb_each`, `jsonb_array_elements`). Setiap objek yang punya kunci `source` bernilai `ADMIN_CORRECTION` atau `OPERATOR_CORRECTION` menghasilkan satu baris. Indeks array diganti `*`, misalnya `cane_blocks.*.net_weight_kg`. `IMMUTABLE`, bukan `SECURITY DEFINER`, tanpa grant ke runtime role.
  - `sobatnira.platform_ai_quality(p_from timestamptz, p_to timestamptz, p_document_type text) RETURNS jsonb`. `p_document_type` null berarti semua, selain itu `TRUCK_ARRIVAL_NOTE` atau `PRODUCTION_NOTE`.
    ```
    { approved: int, approvedWithoutCorrection: int,
      adminCorrected: int, operatorCorrected: int,                 -- dokumen, boleh tumpang tindih
      topCorrectedFields: [{ documentType, path, admin: int, operator: int }],  -- 10 teratas per tipe
      attempts: int, failedAttempts: int, failedJobs: int,
      latencyP50Ms: int|null, latencyP95Ms: int|null, geminiFallbackShare: number|null,  -- 0..1
      photosPerApprovedNote: number|null, photosAlarm: boolean,
      factoriesOverPhotoAlarm: [{ factoryId, factoryName, photosPerNote }] }
    ```
    `photosAlarm` = `photosPerApprovedNote > photos_per_note_alarm`.
  - `sobatnira.platform_queues() RETURNS jsonb`:
    ```
    { ocr:    { queued, processing, stuck, failedRecent: [{ jobId, at, errorCode }] },     -- 10 terakhir
      whatsapp: { queued, stuck, lastSentAt },                       -- public.whatsapp_notices + sobatnira.whatsapp_messages
      reports:  { queued, stuck, failedRecent: [{ reportId, at }] } }
    ```
    `stuck` = status `QUEUED`/`PROCESSING` dengan `available_at` lebih tua dari `stuck_job_minutes`. Tabel `public.*` yang tidak ada menghasilkan `null` untuk bagiannya.

- [ ] **Step 1: Tulis tes database yang gagal**

Fixture dan guard sama dengan Task 1. Jam tetap: approval dan submission diberi timestamp eksplisit.

```js
test('platform metrics count first approvals once and handle empty factories', async () => {
  // F1: dokumen D1, 2 foto (01-11 08:00, 01-11 09:00), revisi v1 tanpa koreksi disahkan 01-11 10:00,
  //     dikembalikan, revisi v2 dengan ADMIN_CORRECTION disahkan ulang 03-11 (tidak dihitung lagi).
  // F1: dokumen D2 disahkan pertama kali 2026-10-15 lalu disahkan ulang 2026-11-05.
  // F1: dokumen D3, 1 foto 02-11 08:00, revisi pertama yang disahkan 02-11 08:30 punya
  //     ADMIN_CORRECTION di cane_blocks[0].net_weight_kg.
  // F2: tidak ada data. Attempts: 3 sukses (duration 1000, 2000, 9000; reread_attempts 0,1,0) + 1 gagal.
  const a = await q("SELECT sobatnira.platform_adoption('2026-11-01T00:00+07','2026-12-01T00:00+07') v");
  const f1 = a.v.factories.find(f => f.factoryId === F1), f2 = a.v.factories.find(f => f.factoryId === F2);
  assert.equal(f1.approved, 2);              // D1 dan D3, masing-masing sekali; D2 tidak (pertama kali 15-10)
  assert.equal(f1.photos, 3);
  assert.equal(f1.revisedByAdmin, 1);        // hanya D3: dinilai dari revisi pada approval pertama
  assert.equal(f1.medianMinutesToApprove, 75); // median dari 120 (D1) dan 30 (D3)
  assert.deepEqual([f2.approved, f2.medianMinutesToApprove, f2.inactive], [0, null, true]);

  const ai = await q("SELECT sobatnira.platform_ai_quality('2026-11-01T00:00+07','2026-12-01T00:00+07',NULL) v");
  assert.equal(ai.v.attempts, 4);
  assert.equal(ai.v.failedAttempts, 1);
  assert.equal(ai.v.latencyP50Ms, 2000);
  assert.ok(Math.abs(ai.v.geminiFallbackShare - 1 / 3) < 1e-9);
  const empty = await q("SELECT sobatnira.platform_ai_quality('2020-01-01T00:00+07','2020-01-02T00:00+07',NULL) v");
  assert.deepEqual([empty.v.approved, empty.v.latencyP50Ms, empty.v.photosPerApprovedNote], [0, null, null]);

  const fields = await q(`SELECT * FROM sobatnira.platform_corrected_fields($1)`, [EXTRACTION_WITH_CORRECTION]);
  assert.deepEqual(fields, [{ path: 'cane_blocks.*.net_weight_kg', source: 'ADMIN_CORRECTION' }]);

  const queues = await q('SELECT sobatnira.platform_queues() v');
  assert.equal(queues.v.ocr.stuck, 1);       // satu job QUEUED dengan available_at 20 menit lalu
  assert.ok(!JSON.stringify([a, ai, queues]).match(/"(extraction|envelope|phone_e164)"/));
});
```

- [ ] **Step 2: Jalankan dan pastikan gagal**

Run: `npm run build && node --test test/integration/platform-metrics-database.test.cjs`
Expected: FAIL, `function sobatnira.platform_adoption(...) does not exist`

- [ ] **Step 3: Tulis migrasi 049 sesuai Interfaces dan tambah grants**

Grant ke runtime role hanya untuk `platform_adoption`, `platform_ai_quality`, dan `platform_queues`.

- [ ] **Step 4: Jalankan ulang tes**

Run: `npm run db:migrate && npm run build && node --test test/integration/platform-metrics-database.test.cjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/api/migrations/049_platform_metrics.sql apps/api/scripts/database-runtime-grants.sql apps/api/test/integration/platform-metrics-database.test.cjs
git commit -m "feat(api): add platform adoption, AI quality and queue metrics"
```

### Task 3: Endpoint tenant, user, dan audit

**Files:**
- Create: `apps/api/src/platform/platform-read.repository.ts`
- Create: `apps/api/src/platform/platform-query.ts`
- Create: `apps/api/src/platform/platform-read.controller.ts`
- Modify: `apps/api/src/platform/platform.module.ts`
- Create: `apps/api/test/platform-read.test.cjs`

**Interfaces:**
- Consumes: fungsi SQL Task 1, `PlatformOnly`, `DatabaseService.query`.
- Produces:
  - `platform-query.ts`:
    - `parseRange(from?: string, to?: string, now?: Date): { from: Date; to: Date }`. Hasilnya batas Jakarta, `to` eksklusif (hari `to` + 1). Melempar `BadRequestException('Rentang tanggal tidak valid.')`.
    - `parseLimit(raw?: string): number`, default 50, maksimal 100, selain bilangan bulat 1..100 → 400 `Parameter limit tidak valid.`
    - `encodeCursor(parts: string[]): string`, `decodeCursor(raw: string | undefined, size: number): string[] | null`. Cursor rusak → 400 `Cursor tidak valid.`
    - `parseUuid(raw: string): string`. Bukan UUID → 400 `ID tidak valid.`
  - `PlatformReadRepository`: `tenants(cursor, limit)`, `tenant(id)`, `factoryUsers(factoryId)`, `audit({ tenantId?, from, to, beforeId?, limit })`, `adoption(range)`, `aiQuality(range, documentType)`, `queues()`. Respons dipetakan ke camelCase.
  - Route:
    - `GET /platform/tenants?cursor&limit` (`tenants`) → `{ items: Tenant[], nextCursor }`
    - `GET /platform/tenants/:id` (`tenants`) → `Tenant & { memberCount }`, 404 `Tenant tidak ditemukan.`
    - `GET /platform/factories/:id/users` (`users`) → `{ items: FactoryUser[] }`
    - `GET /platform/audit?tenantId&from&to&cursor&limit` (`audit`) → `{ items, nextCursor }`
  - Tipe respons (diekspor dari `platform.types.ts` dan disalin ke admin di Task 5): `Tenant { id, name, isActive, createdAt, lastApprovedAt, factories: { id, name, isActive, lastApprovedAt }[] }`, `FactoryUser { kind: 'member'|'operator', id, display, role, isActive, reviewActive, lastActivityAt, mismatch }`, `AuditEntry { id, actorEmail, action, targetTenantId, targetFactoryId, reason, metadata, createdAt }`.

- [ ] **Step 1: Tulis tes yang gagal**

Pola `test/platform.test.cjs`: fixture Auth palsu dengan token AAL2, `findPlatformAccess` di-stub, dan method `PlatformReadRepository` di-stub.

```js
test('parseRange accepts Jakarta days and rejects bad ranges', () => {
  const now = new Date('2026-12-10T05:00:00Z');
  assert.deepEqual(parseRange('2026-11-01', '2026-11-30', now),
    { from: new Date('2026-10-31T17:00:00Z'), to: new Date('2026-11-30T17:00:00Z') });
  assert.equal(parseRange(undefined, undefined, now).to.toISOString(), '2026-12-10T17:00:00.000Z');
  for (const [f, t] of [['2026-11-30','2026-11-01'], ['2026-01-01','2026-12-01'], ['2026-02-30','2026-03-01'], ['11/01/2026','2026-11-30']])
    assert.throws(() => parseRange(f, t, now), /Rentang tanggal tidak valid/);
});

test('tenant routes paginate and never leak note content', async (t) => {
  const f = await fixture(t);   // repository.tenants mengembalikan 51 baris palsu bila limit 50 diminta 51
  const page = await f.get('/platform/tenants?limit=50');
  assert.equal(page.status, 200);
  const body = await page.json();
  assert.equal(body.items.length, 50);
  assert.ok(body.nextCursor);
  assert.equal((await f.get('/platform/tenants?cursor=%%%')).status, 400);
  assert.equal((await f.get('/platform/tenants/not-a-uuid')).status, 400);
  assert.equal((await f.get('/platform/tenants/' + MISSING)).status, 404);
  assert.equal((await f.get('/platform/audit?from=2026-01-01&to=2026-12-01')).status, 400);
  assert.ok(!JSON.stringify(body).match(/"(extraction|envelope|phone_e164)"/));
});

test('platform read routes require aal2 platform access', async (t) => {
  const f = await fixture(t);
  for (const path of ['/platform/tenants', '/platform/factories/' + F1 + '/users', '/platform/audit'])
    assert.equal((await f.get(path, AAL1)).status, 401);
});
```

- [ ] **Step 2: Jalankan dan pastikan gagal**

Run: `npm test`
Expected: FAIL pada tes baru (`Cannot find module '../dist/platform/platform-query'`)

- [ ] **Step 3: Implementasikan `platform-query.ts`, repository, dan controller sesuai Interfaces**

Daftarkan `PlatformReadRepository` dan `PlatformReadController` di `PlatformModule`, lalu impor `DatabaseModule`. Repository meminta `limit + 1` baris dan memotongnya untuk menentukan `nextCursor`.

- [ ] **Step 4: Jalankan ulang tes**

Run: `npm test`
Expected: PASS, 0 gagal

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/platform apps/api/test/platform-read.test.cjs
git commit -m "feat(api): expose platform tenant, user and audit read routes"
```

### Task 4: Endpoint metrik dan status sistem

**Files:**
- Modify: `apps/api/src/platform/platform-read.controller.ts`
- Create: `apps/api/src/platform/platform-status.service.ts`
- Modify: `apps/api/test/platform-read.test.cjs`

**Interfaces:**
- Consumes: `parseRange`, `PlatformReadRepository.adoption|aiQuality|queues` (Task 3), `checkConnections(config, probes?)` dari `src/connections/connection-checks.ts`, `BACKEND_CONFIG`.
- Produces:
  - `GET /platform/metrics/adoption?from&to` (`adoption`) → JSON `platform_adoption` apa adanya, ditambah `{ from, to }` (tanggal `YYYY-MM-DD`).
  - `GET /platform/metrics/ai-quality?from&to&documentType` (`ai-quality`). `documentType` selain `TRUCK_ARRIVAL_NOTE`/`PRODUCTION_NOTE` → 400 `Tipe nota tidak valid.`
  - `GET /platform/system/status` (`system`) → `{ checkedAt, services: ConnectionResult[], queues }`.
  - `PlatformStatusService.status(): Promise<{ checkedAt: string; services: ConnectionResult[]; queues: unknown }>`. Hasil disimpan di memori 30 detik supaya refresh berulang tidak memicu probe ke semua layanan. `shortcut: cache per proses, ganti ke Redis bila API jalan lebih dari satu instance`.

- [ ] **Step 1: Tulis tes yang gagal**

```js
test('metrics routes validate input and pass Jakarta range', async (t) => {
  const f = await fixture(t);
  let seen;
  f.read.adoption = async (range) => { seen = range; return { weeklyActiveFactories: 0, factories: [] }; };
  const res = await f.get('/platform/metrics/adoption?from=2026-11-01&to=2026-11-30');
  assert.equal(res.status, 200);
  assert.equal(seen.from.toISOString(), '2026-10-31T17:00:00.000Z');
  assert.deepEqual((await res.json()).to, '2026-11-30');
  assert.equal((await f.get('/platform/metrics/ai-quality?documentType=NOTA')).status, 400);
});

test('system status caches probes for 30 seconds', async (t) => {
  const f = await fixture(t);
  let probes = 0;
  f.status.probe = async () => { probes++; return []; };
  await f.get('/platform/system/status');
  await f.get('/platform/system/status');
  assert.equal(probes, 1);
});
```

- [ ] **Step 2: Jalankan dan pastikan gagal**

Run: `npm test`
Expected: FAIL, 404 pada `/platform/metrics/adoption`

- [ ] **Step 3: Implementasikan route dan `PlatformStatusService`**

`probe` adalah method publik yang membungkus `checkConnections(config)`, supaya bisa di-stub di tes.

- [ ] **Step 4: Jalankan ulang tes**

Run: `npm test`
Expected: PASS, 0 gagal

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/platform apps/api/test/platform-read.test.cjs
git commit -m "feat(api): expose platform metrics and system status"
```

### Task 5: Kerangka navigasi dan klien API di `apps/admin`

**Files:**
- Create: `apps/admin/src/api/client.ts`, `apps/admin/src/api/types.ts`
- Create: `apps/admin/src/routes.ts`, `apps/admin/src/routes.test.ts`
- Create: `apps/admin/src/layout/Shell.tsx`
- Modify: `apps/admin/src/App.tsx` (`Dashboard` memakai `Shell`)
- Modify: `apps/admin/src/api/platform.ts` (`fetchPlatformMe` memakai `platformGet`)
- Modify: `apps/admin/src/styles.css`

**Interfaces:**
- Produces:
  - `platformGet<T>(path: string, token: string, query?: Record<string, string | undefined>): Promise<T>`. Query kosong dibuang. Status non-OK melempar `PlatformAccessError(status)`.
  - `types.ts`: `Tenant`, `FactoryUser`, `AuditEntry`, `Page<T> = { items: T[]; nextCursor: string | null }`, `Adoption`, `AiQuality`, `SystemStatus`, sesuai bentuk JSON Task 3–4.
  - `routes.ts`:
    - `type Route = { name: 'tenants' } | { name: 'tenant'; id: string } | { name: 'adoption' } | { name: 'ai-quality' } | { name: 'system' } | { name: 'audit' }`.
    - `parseRoute(hash: string): Route`, default `tenants`. `routeHref(route: Route): string`.
    - `useRoute(): Route` membaca `location.hash` dan mendengarkan `hashchange`.
  - `NAV_AREAS` untuk menu. Item hanya tampil bila modulnya ada di `me.modules`:
    - Pelanggan: `tenants` (Tenant & pabrik), `adoption` (Adopsi)
    - Operasional: `ai-quality` (Kualitas AI), `system` (Status sistem)
    - Keamanan: `audit` (Log audit)
    - Bisnis: kosong, tampil `Segera hadir`
  - `Shell({ me, email, children })`: sidebar navigasi, email, dan tombol `Keluar`.
  - Penanganan 401/429 di UI (catatan tertunda Fase 0): 401 → `Sesi berakhir. Silakan masuk lagi.` lalu `signOut`. 429 → `Terlalu banyak permintaan. Coba lagi sebentar.`

- [ ] **Step 1: Tulis tes yang gagal**

```ts
test('parseRoute maps hashes and falls back to tenants', () => {
  expect(parseRoute('#/tenants/1b0e…')).toEqual({ name: 'tenant', id: '1b0e…' });
  expect(parseRoute('#/ai-quality')).toEqual({ name: 'ai-quality' });
  expect(parseRoute('#/unknown')).toEqual({ name: 'tenants' });
  expect(routeHref({ name: 'tenant', id: 'x' })).toBe('#/tenants/x');
});

test('platformGet drops empty query values and throws status errors', async () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 429 }));
  vi.stubGlobal('fetch', fetchMock);
  await expect(platformGet('/platform/tenants', 't', { cursor: undefined, limit: '50' }, 'http://api'))
    .rejects.toMatchObject({ status: 429 });
  expect(fetchMock.mock.calls[0][0]).toBe('http://api/platform/tenants?limit=50');
});
```

Tambahkan parameter keempat `baseUrl = import.meta.env.VITE_API_BASE_URL` ke `platformGet` (pola `fetchPlatformMe`).

- [ ] **Step 2: Jalankan dan pastikan gagal**

Run: `npm test` (di `apps/admin`)
Expected: FAIL, modul `./routes` tidak ditemukan

- [ ] **Step 3: Implementasikan sesuai Interfaces**

- [ ] **Step 4: Jalankan ulang tes dan build**

Run: `npm test && npm run build`
Expected: PASS, build sukses

- [ ] **Step 5: Commit**

```bash
git add apps/admin
git commit -m "feat(admin): add navigation shell and platform API client"
```

### Task 6: Halaman Pelanggan (tenant, detail, user, adopsi) dan ekspor CSV

**Files:**
- Create: `apps/admin/src/lib/csv.ts`, `apps/admin/src/lib/csv.test.ts`
- Create: `apps/admin/src/lib/format.ts`, `apps/admin/src/lib/format.test.ts`
- Create: `apps/admin/src/components/DataTable.tsx` (TanStack Table, tombol `Ekspor CSV`)
- Create: `apps/admin/src/pages/TenantsPage.tsx`, `TenantDetailPage.tsx`, `AdoptionPage.tsx`
- Create: `apps/admin/src/components/RangePicker.tsx`
- Modify: `apps/admin/package.json` (tambah `@tanstack/react-table`)

**Interfaces:**
- Consumes: `platformGet`, tipe di `types.ts`, `routeHref` (Task 5).
- Produces:
  - `toCsv<T>(rows: T[], columns: { header: string; value: (row: T) => unknown }[]): string`. Format RFC 4180 dengan `\r\n`. Sel yang mengandung `,` `"` `\r` `\n` dibungkus kutip dan kutipnya digandakan. Sel teks yang diawali `=` `+` `-` `@` diberi awalan `'`. `null`/`undefined` menjadi sel kosong.
  - `downloadCsv(name: string, csv: string): void`, dengan BOM UTF-8 agar Excel membaca huruf Indonesia.
  - `format.ts`: `fmtDate(iso: string | null): string` (zona `Asia/Jakarta`, `—` untuk null), `fmtPercent(n: number | null): string` (1 desimal, `—`), `fmtNumber(n: number | null): string` (`id-ID`, `—`).
  - `DataTable<T>({ rows, columns, csvName, empty })`. `empty` adalah teks saat tidak ada baris.
  - `RangePicker({ value, onChange })` dengan preset 7 hari, 30 hari, 90 hari, dan isian tanggal manual. Nilainya `{ from, to }` string `YYYY-MM-DD`.
- Isi halaman:
  - `TenantsPage`: kolom nama, status (Aktif/Nonaktif), jumlah pabrik, nota sah terakhir, dibuat. Tombol `Muat lagi` memakai `nextCursor`. Klik baris membuka detail.
  - `TenantDetailPage`: info tenant, tabel pabrik, dan tabel user per pabrik (`/platform/factories/:id/users`). Baris `mismatch` diberi tanda `Akses review tidak sinkron`. Di bawahnya 20 entri audit tenant.
  - `AdoptionPage`: kartu `Pabrik aktif mingguan`, tabel funnel per pabrik, median waktu sah (menit → jam/menit), ekspor laporan (agen/total), sesi agen owner, hari aktivasi. Tabel `Pabrik tidak aktif` memuat pabrik dengan `inactive`. Satu grafik batang ECharts (diimpor lazy lewat `import('echarts')`) untuk funnel total.

- [ ] **Step 1: Tulis tes yang gagal**

```ts
test('toCsv escapes separators and neutralises formulas', () => {
  const csv = toCsv([{ a: 'x,y', b: 'say "hi"', c: '=SUM(A1)', d: null, e: 'baris\nbaru' }],
    ['a', 'b', 'c', 'd', 'e'].map((k) => ({ header: k, value: (r: any) => r[k] })));
  expect(csv).toBe('a,b,c,d,e\r\n"x,y","say ""hi""",\'=SUM(A1),,"baris\nbaru"');
});

test('format helpers show a dash for missing values', () => {
  expect(fmtPercent(null)).toBe('—');
  expect(fmtPercent(0.3333)).toBe('33,3%');
  expect(fmtDate(null)).toBe('—');
  expect(fmtDate('2026-11-01T17:30:00Z')).toMatch(/02\/11\/2026.*00[.:]30/); // hari Jakarta, bukan UTC
});
```

- [ ] **Step 2: Jalankan dan pastikan gagal**

Run: `npm test`
Expected: FAIL, modul `./csv` tidak ditemukan

- [ ] **Step 3: Pasang dependensi dan implementasikan**

Run: `npm install @tanstack/react-table echarts`

- [ ] **Step 4: Jalankan ulang tes dan build**

Run: `npm test && npm run build`
Expected: PASS. Chunk `echarts` terpisah dari chunk utama di keluaran build.

- [ ] **Step 5: Commit**

```bash
git add apps/admin
git commit -m "feat(admin): add customer pages with CSV export"
```

### Task 7: Halaman Operasional dan Keamanan, dokumentasi

**Files:**
- Create: `apps/admin/src/pages/AiQualityPage.tsx`, `SystemPage.tsx`, `AuditPage.tsx`
- Modify: `apps/admin/src/App.tsx` (petakan route ke halaman)
- Modify: `apps/admin/.env.example` (tambah `VITE_RAILWAY_URL`, `VITE_SENTRY_URL`)
- Modify: `docs/admin-dashboard.md`
- Modify: `docs/superpowers/plans/2026-12-10-superadmin-master-plan.md` (Fase 1 → selesai, setelah merge)

**Interfaces:**
- Consumes: semua dari Task 5–6.
- Isi halaman:
  - `AiQualityPage`: filter rentang dan tipe nota (`Semua`, `Nota Kedatangan Truk`, `Nota Produksi`). Kartu: `% tanpa koreksi` (`approvedWithoutCorrection/approved`), dikoreksi admin, dikoreksi operator, gagal OCR (`failedAttempts/attempts`), latensi p50/p95, `% fallback Gemini`, foto per nota. Bila `photosAlarm`, tampil peringatan berisi ambang dan tabel `factoriesOverPhotoAlarm`. Tabel `topCorrectedFields`.
  - `SystemPage`: status per layanan (`ok` hijau, `failed` merah dengan pesan, `not_configured` abu-abu), antrean OCR/WhatsApp/laporan dengan angka `stuck` disorot bila > 0, daftar gagal terakhir, tautan `Railway` dan `Sentry` bila env terisi, dan `Diperiksa pada <waktu>`. Refetch tiap 60 detik.
  - `AuditPage`: filter rentang dan tenant (opsional), tabel aksi, pelaku, target, alasan, waktu, dengan `Muat lagi`.
- `docs/admin-dashboard.md`: daftar halaman Fase 1, arti setiap metrik (salin definisi Global Constraints), cara mengubah ambang lewat `UPDATE sobatnira.platform_settings` sampai layar ubah Fase 3, langkah deploy (jalankan `db:migrate`, lalu `database-runtime-grants.sql` bila memakai role terpisah, lalu API, lalu admin).

- [ ] **Step 1: Tulis tes yang gagal**

```ts
test('share helper returns null when denominator is zero', () => {
  expect(share(0, 0)).toBeNull();
  expect(share(1, 4)).toBe(0.25);
});
```

`share(part: number, total: number): number | null` diletakkan di `lib/format.ts`.

- [ ] **Step 2: Jalankan dan pastikan gagal**

Run: `npm test`
Expected: FAIL, `share` tidak diekspor

- [ ] **Step 3: Implementasikan halaman dan dokumentasi**

- [ ] **Step 4: Jalankan seluruh verifikasi**

Run: `npm test && npm run build` di `apps/admin`, lalu `npm test` di `apps/api`
Expected: semua PASS, 0 gagal

- [ ] **Step 5: Commit**

```bash
git add apps/admin docs
git commit -m "feat(admin): add AI quality, system status and audit pages"
```

## Setelah semua tugas

- Push branch, CI menjalankan tes database 048–049.
- Terapkan 048–049 ke database Supabase bersama dengan runner proyek atau transaksi setara yang mencatat checksum di `sobatnira._migrations`.
- Uji di browser: login → Tenant & pabrik → detail → Adopsi → Kualitas AI → Status sistem → Log audit, dengan data pilot.
