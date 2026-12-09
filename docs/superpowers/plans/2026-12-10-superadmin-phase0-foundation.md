# Dashboard Superadmin Fase 0 (Fondasi) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Superadmin bisa login ke `apps/admin` dengan MFA dan memanggil `/platform/*` di NestJS yang dijaga policy `platform`, dengan tabel audit platform siap dipakai fase berikutnya.

**Architecture:** Tabel baru `platform_admins` dan `platform_audit_events` di skema `sobatnira`. `AccessGuard` mendapat cabang policy `platform` yang mewajibkan sesi AAL2, akun superadmin aktif, dan akun yang bukan anggota pabrik. `apps/admin` adalah SPA React + Vite yang login lewat Supabase Auth JS, menyelesaikan MFA TOTP, lalu memanggil `GET /platform/me`.

**Tech Stack:** NestJS 11, PostgreSQL, Supabase Auth, `node --test`; React 19, Vite, TypeScript, `@supabase/supabase-js`, `@tanstack/react-query`, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-superadmin-dashboard-design.md`

Fase 1–5 di spec mendapat rencana sendiri setelah fase ini selesai. Masing-masing fase adalah subsistem yang bisa dirilis terpisah.

## Global Constraints

- Semua otorisasi di NestJS. Browser tidak pernah mengakses database atau Supabase selain Auth.
- Route `/platform/*` tidak menerima bypass `x-dev-*`, termasuk di `environment === 'development'`.
- Tabel baru: skema `sobatnira`, `ENABLE ROW LEVEL SECURITY`, `REVOKE ALL ... FROM PUBLIC, anon, authenticated`.
- Migrasi berversi berikutnya: `apps/api/migrations/047_platform_admins.sql`. Migrasi yang sudah diterapkan tidak boleh diubah.
- Akun superadmin ditambahkan langsung di database, tanpa endpoint pendaftaran.
- Akun superadmin tidak boleh sekaligus anggota pabrik aktif.
- MFA hanya diwajibkan oleh guard `platform`. Login aplikasi mobile tidak berubah.
- Build `apps/admin` hanya boleh memuat `VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`. Tidak ada `service_role`/secret key.
- Pesan error API dalam Bahasa Indonesia, mengikuti gaya `access.guard.ts`.
- Fixture dan data uji sintetis.

## Review Focus

1. Token AAL2 milik akun yang sekaligus punya `factory_memberships` aktif: harus ditolak 403, bukan diizinkan. Tes ada di Task 3.
2. Superadmin yang dinonaktifkan (`is_active = false`) dengan token masih berlaku: ditolak di request berikutnya, tanpa cache. Tes ada di Task 2 (integrasi) dan Task 3.
3. Header `x-dev-*` lengkap di environment `development` ke route `/platform/*`: diabaikan, tetap 401 tanpa token. Tes ada di Task 3.
4. Access token yang bukan JWT atau payload rusak: diperlakukan sebagai AAL1, bukan error 500. Tes ada di Task 1.
5. Superadmin yang belum mendaftarkan faktor MFA di `apps/admin`: diarahkan ke pendaftaran TOTP, bukan layar kosong atau loop login. Tes ada di Task 5.

---

### Task 1: Level sesi (AAL) di `SupabaseAuthService`

**Files:**
- Modify: `apps/api/src/auth/auth.types.ts`
- Modify: `apps/api/src/auth/supabase-auth.service.ts`
- Test: `apps/api/test/auth.test.cjs`

**Interfaces:**
- Produces: `AuthUser` mendapat field `aal: 'aal1' | 'aal2'`. Fungsi ekspor `sessionAssuranceLevel(token: string): 'aal1' | 'aal2'` di `supabase-auth.service.ts`.

- [ ] **Step 1: Write the failing test** di `apps/api/test/auth.test.cjs`

```js
const { sessionAssuranceLevel } = require('../dist/auth/supabase-auth.service');
const jwt = (payload) => ['{"alg":"HS256"}', JSON.stringify(payload), 'sig']
  .map((part, i) => i < 2 ? Buffer.from(part).toString('base64url') : part).join('.');

test('session assurance level reads aal only from a JWT payload and defaults to aal1', () => {
  assert.equal(sessionAssuranceLevel(jwt({ aal: 'aal2' })), 'aal2');
  assert.equal(sessionAssuranceLevel(jwt({ aal: 'aal1' })), 'aal1');
  assert.equal(sessionAssuranceLevel(jwt({})), 'aal1');
  assert.equal(sessionAssuranceLevel('owner-token'), 'aal1');
  assert.equal(sessionAssuranceLevel('a.!!!.c'), 'aal1');
});
```

Tambahkan juga ke tes `/auth/me` yang sudah ada: `assert.equal(body.user.aal, 'aal1')` untuk token `owner-token`.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/api && npm test`
Expected: FAIL, `sessionAssuranceLevel is not a function`.

- [ ] **Step 3: Implement** `sessionAssuranceLevel(token: string): 'aal1' | 'aal2'` dan isi `aal` di nilai kembalian `verifyAccessToken`.

Decode segmen kedua dengan `Buffer.from(x, 'base64url')`, `JSON.parse`, kembalikan `'aal2'` hanya bila `payload.aal === 'aal2'`, selain itu (termasuk exception) `'aal1'`. Panggil hanya setelah `/auth/v1/user` sukses. Tambahkan komentar satu baris: klaim boleh dibaca karena token sudah divalidasi Supabase di request yang sama.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/api && npm test`
Expected: PASS, semua tes lama tetap lulus.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/auth apps/api/test/auth.test.cjs
git commit -m "feat(api): expose session assurance level on verified users"
```

### Task 2: Migrasi dan repositori superadmin

**Files:**
- Create: `apps/api/migrations/047_platform_admins.sql`
- Create: `apps/api/src/platform/platform.types.ts`
- Create: `apps/api/src/platform/platform.repository.ts`
- Create: `apps/api/test/integration/platform-database.test.cjs`
- Modify: `apps/api/package.json` (script `test:platform-db`)

**Interfaces:**
- Produces:
  - `type PlatformRole = 'superadmin'`
  - `type PlatformModuleKey = 'overview' | 'tenants' | 'users' | 'adoption' | 'ai-quality' | 'usage' | 'costs' | 'plans' | 'system' | 'audit' | 'support-access'`
  - `const PLATFORM_ROLE_MODULES: Record<PlatformRole, readonly PlatformModuleKey[]>`: `superadmin` berisi semua kunci.
  - `interface PlatformAccess { userId: string; role: PlatformRole }`
  - `class PlatformRepository { findPlatformAccess(userId: string): Promise<PlatformAccess | undefined>; recordAudit(event: PlatformAuditEvent): Promise<void> }`
  - `interface PlatformAuditEvent { actorUserId: string; action: string; targetTenantId?: string; targetFactoryId?: string; reason?: string; metadata?: Record<string, unknown> }`

Skema migrasi:

```sql
CREATE TABLE sobatnira.platform_admins (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'superadmin' CHECK (role IN ('superadmin')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sobatnira.platform_audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id uuid NOT NULL REFERENCES sobatnira.platform_admins(user_id),
  action text NOT NULL CHECK (length(btrim(action)) BETWEEN 1 AND 100),
  target_tenant_id uuid REFERENCES sobatnira.tenants(id),
  target_factory_id uuid REFERENCES sobatnira.factories(id),
  reason text CHECK (reason IS NULL OR length(reason) <= 1000),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX platform_audit_events_created_idx ON sobatnira.platform_audit_events(created_at DESC);
-- ditambah ENABLE ROW LEVEL SECURITY dan REVOKE untuk kedua tabel
```

`findPlatformAccess` mengembalikan baris hanya bila `platform_admins.is_active` dan **tidak ada** baris `factory_memberships` aktif untuk user itu (`NOT EXISTS` di SQL yang sama). Tanpa cache, mengikuti komentar di `access.repository.ts`.

- [ ] **Step 1: Write the failing test** `platform-database.test.cjs`, meniru pola `access-database.test.cjs` (transaksi, user `auth.users` sintetis, selalu `ROLLBACK`):
  - `findPlatformAccess(superadmin)` → `{ userId, role: 'superadmin' }`
  - setelah `UPDATE platform_admins SET is_active = false` → `undefined`
  - user yang juga punya `factory_memberships` aktif → `undefined`
  - user tanpa baris → `undefined`
  - `recordAudit({ actorUserId, action: 'platform.test' })` menulis satu baris; `action` kosong ditolak database
  - role `authenticated` tidak bisa `SELECT` dari kedua tabel (cek `has_table_privilege(...) = false`)

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/api && npm run db:migrate && npm run test:platform-db`
Expected: FAIL, modul `dist/platform/platform.repository` tidak ditemukan.

- [ ] **Step 3: Implement** migrasi, `platform.types.ts`, dan `PlatformRepository` (constructor `DatabaseService`, sama seperti `AccessRepository`). Tambah script `"test:platform-db": "npm run build && node --test test/integration/platform-database.test.cjs"`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/api && npm run db:migrate && npm run test:platform-db && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/migrations/047_platform_admins.sql apps/api/src/platform apps/api/test/integration/platform-database.test.cjs apps/api/package.json
git commit -m "feat(api): add platform admin and audit tables"
```

### Task 3: Policy `platform`, `PlatformModule`, dan `GET /platform/me`

**Files:**
- Modify: `apps/api/src/auth/auth.decorators.ts`
- Modify: `apps/api/src/auth/auth.types.ts`
- Modify: `apps/api/src/auth/access.guard.ts`
- Modify: `apps/api/src/auth/auth.module.ts`
- Create: `apps/api/src/platform/platform.module.ts`
- Create: `apps/api/src/platform/platform.controller.ts`
- Modify: `apps/api/src/app.module.ts`
- Test: `apps/api/test/platform.test.cjs`

**Interfaces:**
- Consumes: `AuthUser.aal` (Task 1), `PlatformRepository`, `PLATFORM_ROLE_MODULES`, `PlatformAccess` (Task 2).
- Produces:
  - `AccessPolicy` mendapat varian `{ kind: 'platform'; module: PlatformModuleKey }`
  - decorator `PlatformOnly(module: PlatformModuleKey)` dan param decorator `CurrentPlatformAdmin()`
  - `SecurityRequest.platformAccess?: PlatformAccess`
  - `GET /platform/me` → `{ userId: string, role: 'superadmin', modules: PlatformModuleKey[] }`, policy `PlatformOnly('overview')`

Urutan di guard untuk `kind === 'platform'`, ditempatkan **sebelum** cabang `x-dev-*`: Bearer wajib (401), `verifyAccessToken`, `aal !== 'aal2'` → 403 `'Sesi superadmin memerlukan verifikasi MFA.'`, `findPlatformAccess` kosong → 403 `'Akses superadmin tidak diizinkan.'`, modul tidak ada di `PLATFORM_ROLE_MODULES[role]` → 403. `PlatformRepository` disediakan dan diekspor oleh `AuthModule`, agar guard global bisa menyuntikkannya.

- [ ] **Step 1: Write the failing test** `apps/api/test/platform.test.cjs`, meniru `fixture()` di `auth.test.cjs` (server Auth palsu, `repository.findPlatformAccess` diganti stub). Token dibuat dengan helper `jwt()` dari Task 1:
  - tanpa token → 401
  - token pabrik (`owner-token`) → 403
  - superadmin dengan `aal: 'aal1'` → 403, pesan `'Sesi superadmin memerlukan verifikasi MFA.'`
  - superadmin dengan `aal: 'aal2'` → 200, body `{ userId, role: 'superadmin', modules }` dan `modules` memuat `'overview'`
  - stub mengembalikan `undefined` (nonaktif atau juga anggota pabrik) → 403
  - `environment: 'development'` dengan header `x-dev-user-id`, `x-dev-tenant-id`, `x-dev-factory-id`, `x-dev-role: owner` tanpa token → 401
  - setiap request superadmin memanggil `findPlatformAccess` lagi (hitung pemanggilan = jumlah request)

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/api && npm test`
Expected: FAIL, `/platform/me` 404.

- [ ] **Step 3: Implement** varian policy, decorator, cabang guard, `PlatformModule` + `PlatformController`, lalu daftarkan di `AppModule`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/api && npm test`
Expected: PASS, termasuk `auth.test.cjs` yang lama.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src apps/api/test/platform.test.cjs
git commit -m "feat(api): guard platform routes with superadmin policy"
```

### Task 4: Rate limit `/platform/*`

**Files:**
- Create: `apps/api/src/platform/platform-rate-limit.ts`
- Modify: `apps/api/src/auth/access.guard.ts`
- Test: `apps/api/test/platform.test.cjs`

**Interfaces:**
- Produces: `class PlatformRateLimiter { constructor(limit: number, windowMs: number, now?: () => number); take(key: string): boolean }`. Nilai: 120 request per 60_000 ms per user.

- [ ] **Step 1: Write the failing test**
  - unit: `new PlatformRateLimiter(2, 1000, () => t)` → `take('u')` true, true, false; setelah `t += 1000` → true; key lain tidak terpengaruh
  - HTTP: limiter berbatas 2 disuntikkan ke app tes, request ketiga superadmin → 429 `'Terlalu banyak permintaan. Coba lagi sebentar.'`

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/api && npm test`
Expected: FAIL, modul `platform-rate-limit` tidak ditemukan.

- [ ] **Step 3: Implement** limiter fixed window di `Map`, dipanggil guard setelah `findPlatformAccess` berhasil, dengan key `userId`. Sediakan sebagai provider di `AuthModule` agar tes bisa mengganti instance. Komentar: `// shortcut: per-instance memory, pindah ke Redis (ioredis sudah terpasang) saat API berjalan lebih dari satu instance.`

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/api && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src apps/api/test/platform.test.cjs
git commit -m "feat(api): rate limit platform routes per superadmin"
```

### Task 5: Kerangka `apps/admin` dengan login dan MFA

**Files:**
- Create: `apps/admin/package.json`, `apps/admin/package-lock.json`, `apps/admin/tsconfig.json`, `apps/admin/vite.config.ts`, `apps/admin/index.html`, `apps/admin/.env.example`
- Create: `apps/admin/src/main.tsx`, `apps/admin/src/App.tsx`
- Create: `apps/admin/src/auth/supabase.ts`, `apps/admin/src/auth/auth-step.ts`, `apps/admin/src/auth/LoginPage.tsx`, `apps/admin/src/auth/MfaEnrollPage.tsx`, `apps/admin/src/auth/MfaVerifyPage.tsx`
- Create: `apps/admin/src/api/platform.ts`
- Test: `apps/admin/src/auth/auth-step.test.ts`, `apps/admin/src/api/platform.test.ts`

**Interfaces:**
- Consumes: `GET /platform/me` (Task 3).
- Produces:
  - `type AuthStep = 'login' | 'enroll-mfa' | 'verify-mfa' | 'ready'`
  - `nextAuthStep(input: { hasSession: boolean; currentLevel: 'aal1' | 'aal2' | null; nextLevel: 'aal1' | 'aal2' | null }): AuthStep`
  - `fetchPlatformMe(accessToken: string, baseUrl?: string): Promise<{ userId: string; role: 'superadmin'; modules: string[] }>`, melempar `PlatformAccessError` berisi `status` untuk respons bukan 2xx.

Dependensi: `react`, `react-dom`, `@supabase/supabase-js`, `@tanstack/react-query`; dev: `vite`, `@vitejs/plugin-react`, `typescript`, `vitest`, `@types/react`, `@types/react-dom`. Script: `dev`, `build` (`tsc -b && vite build`), `test` (`vitest run`). `.env.example` berisi tiga variabel `VITE_*` dari Global Constraints dengan nilai contoh.

- [ ] **Step 1: Write the failing tests**

```ts
// auth-step.test.ts
expect(nextAuthStep({ hasSession: false, currentLevel: null, nextLevel: null })).toBe('login');
expect(nextAuthStep({ hasSession: true, currentLevel: 'aal1', nextLevel: 'aal1' })).toBe('enroll-mfa');
expect(nextAuthStep({ hasSession: true, currentLevel: 'aal1', nextLevel: 'aal2' })).toBe('verify-mfa');
expect(nextAuthStep({ hasSession: true, currentLevel: 'aal2', nextLevel: 'aal2' })).toBe('ready');
```

`platform.test.ts` dengan `fetch` di-stub: mengirim `Authorization: Bearer <token>` ke `${baseUrl}/platform/me`; 200 mengembalikan body; 403 melempar `PlatformAccessError` dengan `status === 403`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd apps/admin && npm install && npm test`
Expected: FAIL, modul belum ada.

- [ ] **Step 3: Implement** `auth-step.ts`, `platform.ts`, lalu UI.
  - `App.tsx` membaca sesi dan `supabase.auth.mfa.getAuthenticatorAssuranceLevel()`, lalu merender halaman sesuai `nextAuthStep`.
  - Daftar faktor memakai `mfa.enroll({ factorType: 'totp' })` dan menampilkan QR. Verifikasi memakai `mfa.challengeAndVerify`.
  - Pada `'ready'`, `useQuery` memanggil `fetchPlatformMe`. Status 403 menampilkan `Akun ini tidak memiliki akses superadmin.` dan tombol keluar. Status sukses menampilkan email, role, dan daftar modul sebagai placeholder navigasi.

- [ ] **Step 4: Run tests and build**

Run: `cd apps/admin && npm test && npm run build`
Expected: PASS, folder `dist/` terbentuk. Cek bahwa `dist/` tidak memuat string `service_role` dan `SECRET`.

- [ ] **Step 5: Manual check end-to-end**

Jalankan `npm run dev` di `apps/api` (dengan domain `http://localhost:5173` di `CORS_ORIGINS`) dan di `apps/admin`. Akun superadmin sintetis login, mendaftar TOTP, lalu melihat daftar modul. Akun pabrik sintetis melihat pesan 403.

- [ ] **Step 6: Commit**

```bash
git add apps/admin
git commit -m "feat(admin): scaffold superadmin app with MFA login"
```

### Task 6: CI dan dokumentasi

**Files:**
- Modify: `.github/workflows/ci.yml`
- Modify: `docs/development.md`
- Modify: `docs/contributing.md`
- Create: `docs/admin-dashboard.md`

- [ ] **Step 1: Tambah job `admin`** di `ci.yml`: Node 24, `working-directory: apps/admin`, `npm ci`, `npm test`, `npm run build`, cache `apps/admin/package-lock.json`.

- [ ] **Step 2: Dokumentasi**
  - `docs/admin-dashboard.md`: tujuan, cara menambah superadmin lewat SQL (`INSERT INTO sobatnira.platform_admins(user_id) VALUES (...)`), syarat MFA, variabel `VITE_*`, deploy statis dengan SPA fallback ke `index.html`, dan penambahan domain admin ke `CORS_ORIGINS`.
  - Tautkan dari `docs/development.md`.
  - Tambah baris `apps/admin/` di tabel struktur `docs/contributing.md`. Area branch: `admin`.

- [ ] **Step 3: Verify**

Run: `cd apps/admin && npm ci && npm test && npm run build` dan `cd apps/api && npm test`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add .github/workflows/ci.yml docs
git commit -m "ci(repo): build and test admin app"
```
