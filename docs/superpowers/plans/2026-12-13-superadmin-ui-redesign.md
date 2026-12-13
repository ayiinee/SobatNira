# Redesign UI Dashboard Superadmin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ubah `apps/admin` dari HTML polos menjadi dashboard bersih ala iOS dengan bingkai hijau "lembar melayang", sidebar sudut terbalik, stepper, validasi, toast, dan animasi, tanpa mengubah perilaku bisnis.

**Architecture:** CSS variables (`src/ui/tokens.css`) + komponen milik sendiri di `src/ui/`, tiap komponen dengan CSS-nya sendiri. Animasi lewat `motion`; dialog/tooltip lewat Radix; ikon Lucide; palette lewat `cmdk`. Mode pratinjau (`npm run dev:preview`) mengganti `fetch` untuk `/platform/*` dengan data sintetis dan melewati Supabase, hanya di dev.

**Tech Stack:** React 19, Vite 8, TypeScript, TanStack Query/Table, ECharts, Vitest (+ jsdom, Testing Library untuk tes komponen), motion, @radix-ui/react-dialog, @radix-ui/react-tooltip, lucide-react, cmdk.

**Spec:** `docs/superpowers/specs/2026-12-13-superadmin-ui-redesign-design.md`

## Global Constraints

- Semua kerja di `apps/admin`; jangan sentuh `apps/api`, `apps/mobile` (kecuali membaca/menyalin aset), `apps/ai`.
- Token persis: `--green #174B35`, `--green-hover #2B624B`, `--leaf #4A7160`, `--gold #D3A734`, `--ink #14231C`, `--muted #6B7A73`, `--line #E3E8E4`, `--canvas #F6F7F4`, `--surface #FFFFFF`, `--danger #B3261E`, `--warn-bg #FBF1D6`, `--warn #8A5A00`, `--ok #2F7A52`.
- Font Inter (TTF dari `apps/mobile/assets/sobatnira/fonts`), dasar 13 px; skala 12/13/14/16/20/24/32; judul halaman 24 semibold, letter-spacing -0.02em; angka `tabular-nums`.
- Radius: lembar 20, dialog 22, kartu 14, input/tombol 10, pill/badge 999. Bayangan hanya untuk dialog, toast, palette. Kartu = border 1 px `--line`.
- Lebar minimum 1024 px; konten maks 1280 px. Tanpa mode gelap, tanpa tata letak HP.
- Teks UI Bahasa Indonesia, sentence case; tanpa label HURUF BESAR, tanpa emoji, tanpa gradien dekoratif.
- Animasi navigasi ≤ 450 ms; `<MotionConfig reducedMotion="user">` membungkus app dan CSS animation dimatikan di `@media (prefers-reduced-motion: reduce)`.
- Pertahankan: Idempotency-Key satu per pembukaan dialog (dipakai ulang saat retry), gating `me.modules`, sign-out saat 401 (`main.tsx`), alasan wajib bila `reasonRequired` (maks 1000 karakter), ekspor CSV, periode di query hash, teks `revenue-definitions.ts`.
- Pesan error dari API tetap lewat `apiErrorMessage`.
- Tes komponen memakai `// @vitest-environment jsdom` di baris pertama file; tes lain tetap environment node.
- Verifikasi tiap task dari `apps/admin`: `npm test` dan `npm run build` bersih.
- Commit diakhiri `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

- Dialog gagal kirim lalu diulang: harus tetap memakai Idempotency-Key yang sama dan tidak menutup dialog (tes di Task 4).
- User tanpa modul tertentu: menu, palette, dan tombol aksi untuk modul itu tidak muncul (tes di Task 3 untuk sidebar/palette).
- Kode OTP ditempel dengan spasi atau lebih dari 6 digit: diambil 6 digit pertama saja, lalu dikirim sekali (tes di Task 5).
- Build produksi tidak boleh membawa data pratinjau (cek grep di Task 1 dan Task 8).
- Nilai Stat `null`/tidak tersedia: tampil "—" tanpa animasi hitung, bukan `NaN` (tes di Task 2).

---

### Task 1: Fondasi — dependensi, token, font, mode pratinjau

**Files:**
- Modify: `apps/admin/package.json` (deps + skrip `"dev:preview": "vite --mode preview"`)
- Create: `apps/admin/.env.preview` (`VITE_ADMIN_PREVIEW=1`, `VITE_API_BASE_URL=/preview-api`, `VITE_SUPABASE_URL=http://preview.invalid`, `VITE_SUPABASE_PUBLISHABLE_KEY=preview`)
- Create: `apps/admin/public/fonts/Inter-{Regular,Medium,SemiBold,Bold}.ttf`, `apps/admin/public/art/hero-cane.png` (salin dari mobile)
- Create: `apps/admin/src/ui/tokens.css`, `apps/admin/src/ui/base.css` (reset, @font-face, body, fokus terlihat `outline: 2px solid var(--green); outline-offset: 2px`, reduced motion)
- Delete: `apps/admin/src/styles.css` (ganti impor di `main.tsx`)
- Create: `apps/admin/src/preview/fixtures.ts`, `apps/admin/src/preview/install.ts`
- Modify: `apps/admin/src/main.tsx`, `apps/admin/src/App.tsx`
- Test: `apps/admin/src/preview/fixtures.test.ts`

**Interfaces:**
- Produces: `export const PREVIEW: boolean` di `src/preview/flag.ts` = `import.meta.env.DEV && import.meta.env.VITE_ADMIN_PREVIEW === '1'`.
- Produces: `previewResponse(method: 'GET'|'PUT'|'POST', pathWithQuery: string, body?: unknown): unknown` di `fixtures.ts` (melempar `{status:404}` untuk path tak dikenal); `installPreview(): void` di `install.ts` membungkus `globalThis.fetch` untuk URL yang diawali `/preview-api`, dengan jeda acak 300–600 ms, membalas `Response` JSON.
- Produces: `previewScreen(): 'login'|'enroll'|'verify'|null` dari `?screen=` di `location.search`.

- [ ] **Step 1:** `npm i motion @radix-ui/react-dialog @radix-ui/react-tooltip lucide-react cmdk` dan `npm i -D jsdom @testing-library/react @testing-library/user-event`.
- [ ] **Step 2: Tes gagal** `fixtures.test.ts`:
  - `it('answers every endpoint the pages call')`: untuk tiap path di daftar ini, `previewResponse('GET', p)` tidak `undefined`: `/platform/me`, `/platform/overview?month=2026-12`, `/platform/metrics/revenue`, `/platform/metrics/adoption`, `/platform/metrics/ai-quality`, `/platform/usage`, `/platform/costs`, `/platform/cost-rates`, `/platform/tenants`, `/platform/tenants/<id tenant pertama>`, `/platform/factories/<id pabrik pertama>/users`, `/platform/factories/<id>/support`, `/platform/factories/<id>/support/notes`, `/platform/plans`, `/platform/quota?month=2026-12`, `/platform/invoices`, `/platform/settings`, `/platform/system/status`, `/platform/audit`.
  - `it('me grants every module')`: `previewResponse('GET','/platform/me').modules` berisi `overview, tenants, users, adoption, ai-quality, usage, costs, plans, system, audit, support-access`.
  - `it('POST /platform/tenants adds a tenant that GET then lists')`.
  - `it('unknown path is a 404')`.
  Bentuk data mengikuti `src/api/types.ts` (baca juga halaman yang memanggil endpoint untuk field yang dipakai). Data sintetis: 6 tenant bernama pabrik gula/tebu fiktif, 9 pabrik, campuran aktif/suspend/uji coba, satu kuota terlampaui, dua mendekati, satu tagihan telat, satu tarif biaya kosong, satu layanan sistem `failed`. Tanggal di sekitar 2026-11/12. Email pakai domain `example.com`.
- [ ] **Step 3:** Jalankan `npx vitest run src/preview` → FAIL (modul belum ada).
- [ ] **Step 4:** Implementasi fixtures, install, flag. `main.tsx`: bila `PREVIEW`, `await import('./preview/install')` lalu `installPreview()` sebelum render (impor dinamis di dalam `if (import.meta.env.DEV && …)` agar tree-shaken). `App.tsx`: bila `PREVIEW`, lewati Supabase: `previewScreen()` memilih layar auth, selain itu `{step:'ready', token:'preview', email:'tim@example.com'}`; `onDone` di layar auth pratinjau berpindah ke `ready`. Bungkus app dengan `<MotionConfig reducedMotion="user">`.
- [ ] **Step 5:** `npx vitest run` → PASS; `npm run build` bersih; `grep -r "example.com" dist/assets` → tidak ada hasil (data pratinjau tidak ikut).
- [ ] **Step 6:** `npm run dev:preview` lalu buka `/` di browser: halaman lama tampil dengan data sintetis (styling belum). Hentikan server.
- [ ] **Step 7: Commit** `feat(admin): fondasi token desain dan mode pratinjau`.

### Task 2: Komponen dasar dan umpan balik

**Files:**
- Create di `apps/admin/src/ui/`: `Button.tsx`, `Field.tsx`, `validators.ts`, `Badge.tsx`, `Skeleton.tsx`, `States.tsx` (EmptyState, ErrorState), `Stat.tsx`, `useCountUp.ts`, `Segmented.tsx`, `Tip.tsx`, `Toast.tsx`, `PageHeader.tsx`, `Card.tsx`, masing-masing dengan `.css` sejawat bila perlu; `index.ts` yang mengekspor semuanya.
- Test: `src/ui/validators.test.ts`, `src/ui/Field.test.tsx`, `src/ui/Toast.test.tsx`, `src/ui/Stat.test.tsx`

**Interfaces (Produces):**
- `Button(props: ButtonHTMLAttributes & { variant?: 'primary'|'secondary'|'ghost'|'danger'; size?: 'sm'|'md'; loading?: boolean; icon?: LucideIcon })` — `loading` menonaktifkan tombol, menampilkan spinner, lebar tetap; tekan `scale(.97)`.
- `validators.ts`: `type Rule = (v: string) => string | null`; `required(msg?: string): Rule` (default "Wajib diisi."), `email: Rule` (pesan "Email belum lengkap, contoh: nama@perusahaan.co.id"), `minLength(n: number): Rule` ("Minimal n karakter."), `maxLength(n): Rule` ("Maksimal n karakter."), `validate(v: string, rules: Rule[]): string | null` (pesan pertama).
- `Field({ label, hint?, error?: string|null, valid?: boolean, children })` dan `TextField({ label, hint?, rules?: Rule[], showErrors?: boolean, value, onChange(v: string), type?, ...input })` — error tampil setelah blur atau bila `showErrors`; set `aria-invalid`, `aria-describedby`; kelas `is-bad` memicu guncang 350 ms; `type="email"` yang valid memberi kelas `is-ok` + hint "Format email benar.". Juga `SelectField`, `TextAreaField` dengan props serupa.
- `Badge({ tone: 'neutral'|'ok'|'warn'|'danger', children })`.
- `Skeleton({ width?, height?, radius? })`, `SkeletonRows({ rows: number })`.
- `EmptyState({ icon: LucideIcon, title: string, body?: string, action?: ReactNode })`, `ErrorState({ error: unknown, onRetry: () => void })` — memakai `apiErrorMessage`, tombol "Coba lagi".
- `Stat({ label, value: number|null, format: (n:number)=>string, note?: ReactNode, tone?: 'hero'|'plain', href?: string, tip?: string })` — `null` → "—" tanpa animasi.
- `useCountUp(target: number|null, ms = 900): number|null` — ease-out quartic dari nilai sebelumnya; langsung ke target bila reduced motion.
- `Segmented<T extends string>({ value: T, options: [T, string][], onChange(v: T), label: string })` — indikator meluncur (`motion` `layoutId`), `role="radiogroup"`.
- `Tip({ content: string, children })` — Radix Tooltip, delay 300 ms.
- `ToastProvider` + `useToast(): { success(msg: string): void; error(msg: string): void }` — kanan bawah, spring masuk, hilang setelah 4000 ms, maks 3 tampil, `role="status"`.
- `PageHeader({ title: string, subtitle?: string, actions?: ReactNode })`, `Card({ title?, actions?, children, padded? })`.

- [ ] **Step 1: Tes gagal**
  - `validators.test.ts`: `validate('', [required()])` → "Wajib diisi."; `validate('a@b', [email])` → pesan email; `validate('a@b.co', [email])` → null; `validate('ab', [minLength(3)])` → "Minimal 3 karakter.".
  - `Field.test.tsx`: TextField dengan `rules=[required()]` tidak menampilkan error sebelum blur; setelah blur kosong menampilkan "Wajib diisi." dan input `aria-invalid="true"`; dengan `showErrors` error langsung tampil.
  - `Toast.test.tsx` (fake timers): `success('Paket disimpan')` menampilkan teks itu di `role="status"`, hilang setelah 4000 ms.
  - `Stat.test.tsx`: `value={null}` menampilkan "—"; `value={0}` menampilkan hasil `format(0)`.
- [ ] **Step 2:** `npx vitest run src/ui` → FAIL.
- [ ] **Step 3:** Implementasi. Gaya mengikuti prototipe `interaksi.html` (input fokus: border `--green` + ring `0 0 0 4px rgba(23,75,53,.1)`).
- [ ] **Step 4:** `npm test` → PASS; `npm run build` bersih.
- [ ] **Step 5: Commit** `feat(admin): komponen dasar, validasi, dan toast`.

### Task 3: Shell, navigasi, dan command palette

**Files:**
- Modify: `apps/admin/src/layout/Shell.tsx`; Create: `src/layout/Shell.css`, `src/layout/Sidebar.tsx`, `src/layout/Topbar.tsx`, `src/layout/CommandPalette.tsx`, `src/layout/nav.ts`, `src/layout/PageTransition.tsx`
- Modify: `apps/admin/src/routes.ts` (tambah ikon per item, gabungkan label tampil; jangan ubah `parseRoute`/`routeHref`), `apps/admin/src/App.tsx` (pasang `ToastProvider`, `PageTransition`, state memuat/error memakai komponen Task 2)
- Test: `src/layout/nav.test.ts`, `src/layout/CommandPalette.test.tsx`

**Interfaces:**
- Consumes: Task 2 (`Button`, `Tip`, `ToastProvider`, `Skeleton`, `ErrorState`).
- Produces: `visibleNav(modules: string[]): { label: string; items: NavItem[] }[]` di `nav.ts` (grup tanpa item terlihat dihapus; grup "Segera hadir" lama tidak ditampilkan); `NavItem = { route: Route; label: string; icon: LucideIcon; module: string }`.
- Produces: `breadcrumb(route: Route, names: { tenant?: string; factory?: string }): { label: string; href?: string }[]` — `tenant` → `[{Tenant & pabrik, #/tenants}, {nama tenant}]`; `support` → `[{Tenant & pabrik}, {nama pabrik}, {Akses support}]`; lainnya satu item.
- Produces: `CommandPalette({ modules: string[], tenants?: { id: string; name: string }[] })` membuka dengan Ctrl+K / ⌘K dan tombol cari di topbar; memilih item mengubah `location.hash`.

Ketentuan tampilan:
- `.frame`: `background: var(--green)`, padding `10px 10px 10px 0`, tinggi 100vh, `min-width: 1024px`.
- Sidebar 232 px: merek (kotak emas 26 px radius 8 + "SobatNira" + "Superadmin" kecil), grup berlabel (warna `#8FB0A0`, 12 px), item 36 px dengan ikon 16 px, profil (inisial dalam lingkaran, email terpotong) dan tombol ikon keluar dengan Tip "Keluar".
- Pill aktif: `motion.div layoutId="nav-pill"` di belakang item aktif, transisi `{type:'spring', stiffness: 520, damping: 42}`, `background: var(--canvas)`, radius `12px 0 0 12px`, dua pseudo-elemen 16×16 (atas `border-bottom-right-radius:16px; box-shadow: 6px 6px 0 6px var(--canvas)`, bawah `border-top-right-radius:16px; box-shadow: 6px -6px 0 6px var(--canvas)`).
- Lembar: `background: var(--canvas)`, radius 20, `overflow: auto`; topbar lengket 56 px dengan breadcrumb kiri dan tombol "Cari  Ctrl K" kanan.
- `PageTransition`: `AnimatePresence mode="wait"` dengan key route; masuk `{opacity:0,y:8,filter:'blur(2px)'}` → normal 0,35 s `[.32,.72,0,1]`; keluar opacity 0 dalam 0,12 s.

- [ ] **Step 1: Tes gagal**
  - `nav.test.ts`: `visibleNav(['overview'])` hanya berisi grup Ringkasan dan Bisnis→Pendapatan; `visibleNav([])` → `[]`; `breadcrumb({name:'tenant',id:'t1'},{tenant:'PG Makmur'})` → dua item dengan item kedua "PG Makmur".
  - `CommandPalette.test.tsx`: dengan `modules=['tenants']` dan `tenants=[{id:'t1',name:'PG Makmur'}]`, menekan Ctrl+K membuka dialog; mengetik "makmur" menampilkan "PG Makmur"; Enter → `location.hash === '#/tenants/t1'`; item "Pendapatan" tidak ada.
- [ ] **Step 2:** `npx vitest run src/layout` → FAIL.
- [ ] **Step 3:** Implementasi. Nama tenant/pabrik untuk breadcrumb diambil dari cache TanStack Query (`['tenant', id, token]`) bila ada, selain itu tanpa nama.
- [ ] **Step 4:** `npm test`, `npm run build` bersih. `npm run dev:preview`: berpindah menu memperlihatkan pill meluncur dengan sudut terbalik menyambung ke lembar; screenshot.
- [ ] **Step 5: Commit** `feat(admin): shell lembar melayang dengan sidebar sudut terbalik`.

### Task 4: Dialog aksi bertahap, tabel, dan pemilih periode

**Files:**
- Modify: `apps/admin/src/components/ActionDialog.tsx` (+ `ActionDialog.css`), `DataTable.tsx` (+ css), `RangePicker.tsx`
- Create: `apps/admin/src/components/dialog-steps.ts`
- Replace: `apps/admin/src/components/ActionDialog.test.tsx` (jadi tes jsdom + Testing Library)
- Test: `src/components/dialog-steps.test.ts`

**Interfaces:**
- Consumes: Task 2 (`Button`, `TextField`, `SelectField`, `TextAreaField`, validators, `useToast`, `EmptyState`).
- Props `ActionDialog`, `DialogField`, `DialogAction` tidak berubah. Tambahan opsional: `successMessage?: string` (default: `${confirmLabel} berhasil.`) dan `DialogField.rules?: Rule[]`.
- Produces: `dialogSteps({ fields: number, reasonRequired: boolean }): ('fields'|'review')[]` — `fields>0` → `['fields','review']`; `fields==0` → `['review']`. Langkah "review" berisi ringkasan isian + kolom alasan (wajib atau opsional) dan tombol `confirmLabel`. Langkah sukses tidak termasuk daftar (selalu terakhir).
- `DataTable` props sama + opsional `emptyIcon?: LucideIcon`, `highlightId?: (row: T) => boolean`.
- `RangePicker` props sama; preset jadi `Segmented` (7/30/90 hari, terpilih bila sama dengan `presetRange`), tanggal manual tetap ada.

Perilaku dialog: Radix Dialog, kartu radius 22, masuk spring (`scale .96→1, y 8→0`), scrim `rgba(20,35,28,.28)` + `backdrop-filter: blur(3px)`. Indikator langkah (lingkaran bernomor + garis progres yang terisi) hanya bila langkah > 1; langkah selesai berisi ikon centang. "Lanjut" memvalidasi isian (field teks/tanggal wajib diisi bila tanpa `rules`), gagal → `showErrors`. Kirim: tombol `loading`; berhasil → layar sukses (centang SVG tergambar 600 ms + `successMessage`), tutup otomatis 1100 ms lalu `toast.success(successMessage)`; gagal → tetap di langkah review, `role="alert"` dengan `apiErrorMessage`, Idempotency-Key sama saat diulang. Esc/scrim tidak menutup saat `busy`.

Tampilan tabel: kartu putih radius 14, header lengket (`--muted`, 12 px, tanpa huruf besar), hover baris `#F3F6F4`, baris yang dapat diklik diberi chevron di kolom terakhir dan bisa dibuka dengan Enter (`tabIndex=0`), tombol "Ekspor CSV" ghost kecil dengan ikon `Download` di atas kanan tabel, baris `highlightId` beranimasi latar `#E3F0E8 → transparan` 1,6 s.

- [ ] **Step 1: Tes gagal**
  - `dialog-steps.test.ts`: `dialogSteps({fields:2,reasonRequired:true})` → `['fields','review']`; `dialogSteps({fields:0,reasonRequired:false})` → `['review']`.
  - `ActionDialog.test.tsx` (jsdom): (a) `onSubmit` gagal sekali lalu klik konfirmasi lagi → dua panggilan dengan key yang sama, dialog belum menutup setelah gagal dan menampilkan alert; (b) `reasonRequired` → klik konfirmasi dengan alasan kosong tidak memanggil `onSubmit` dan menampilkan "Wajib diisi."; (c) dengan satu field teks kosong, "Lanjut" tidak berpindah langkah; (d) sukses → teks sukses tampil lalu `onClose` dipanggil setelah 1100 ms (fake timers).
- [ ] **Step 2:** `npx vitest run src/components` → FAIL.
- [ ] **Step 3:** Implementasi.
- [ ] **Step 4:** `npm test`, `npm run build` bersih.
- [ ] **Step 5: Commit** `feat(admin): dialog aksi bertahap, tabel, dan pemilih periode`.

### Task 5: Login dan MFA

**Files:**
- Create: `apps/admin/src/auth/AuthLayout.tsx` (+ css), `src/auth/OtpInput.tsx`, `src/auth/otp.ts`
- Modify: `LoginPage.tsx`, `MfaEnrollPage.tsx`, `MfaVerifyPage.tsx`
- Test: `src/auth/otp.test.ts`, `src/auth/OtpInput.test.tsx`

**Interfaces:**
- Consumes: Task 2 (`Button`, `TextField`, validators), `AuthStep` dari `auth-step.ts`.
- Produces: `AuthLayout({ step: 'login'|'enroll-mfa'|'verify-mfa', hasEnroll: boolean, children })` — kiri panel hijau 44% lebar (merek, gambar `/art/hero-cane.png` object-fit cover dengan overlay hijau 55%, satu kalimat "Pantau pilot SobatNira dari satu tempat."), kanan kartu form 400 px di tengah. Indikator langkah: `hasEnroll` → "Masuk", "Pasang autentikator", "Verifikasi"; selain itu "Masuk", "Verifikasi". `MfaEnrollPage` memakai `hasEnroll=true`; `LoginPage` dan `MfaVerifyPage` memakai `hasEnroll=false` *(keputusan saya: saat login belum diketahui apakah akun sudah punya MFA, jadi tampilkan dua langkah)*.
- Produces: `normalizeOtp(input: string): string` (ambil digit saja, maks 6) di `otp.ts`.
- Produces: `OtpInput({ value: string, onChange(v: string), onComplete(code: string), invalid?: boolean, disabled?: boolean })` — enam kotak 48×56, auto-maju saat ketik, Backspace mundur, tempel diisi lewat `normalizeOtp`, `onComplete` sekali saat 6 digit, `invalid` memicu guncang dan kosongkan, `autoComplete="one-time-code"` di kotak pertama, `aria-label="Digit n dari 6"`.

Login: TextField email (`rules=[required(), email]`), kata sandi dengan tombol ikon tampil/sembunyi (`aria-label` berganti) dan peringatan "Caps Lock aktif" via `getModifierState('CapsLock')`, tombol "Masuk" `loading`, error "Email atau kata sandi salah." di `role="alert"` + guncang kartu. Enroll: QR 180 px dalam kartu bergaris, kunci manual dengan tombol salin (ikon → centang + "Disalin" 1,5 s), OtpInput yang kirim otomatis; "Keluar" sebagai tombol ghost. Verify: OtpInput kirim otomatis, error "Kode tidak valid. Coba lagi." Perilaku Supabase tetap sama seperti sekarang.

- [ ] **Step 1: Tes gagal**
  - `otp.test.ts`: `normalizeOtp('12 34 56')` → `'123456'`; `normalizeOtp('1234567')` → `'123456'`; `normalizeOtp('ab')` → `''`.
  - `OtpInput.test.tsx`: tempel "123 456" ke kotak pertama → `onComplete` dipanggil sekali dengan `'123456'`; mengetik "1" memindahkan fokus ke kotak kedua.
- [ ] **Step 2:** `npx vitest run src/auth` → FAIL.
- [ ] **Step 3:** Implementasi.
- [ ] **Step 4:** `npm test`, `npm run build`. `npm run dev:preview` dengan `?screen=login`, `?screen=enroll`, `?screen=verify`; screenshot ketiganya.
- [ ] **Step 5: Commit** `feat(admin): login dan MFA bertahap`.

### Task 6: Halaman analitik

**Files:**
- Create: `apps/admin/src/lib/chart-theme.ts`, `apps/admin/src/pages/pages.smoke.test.tsx`
- Modify: `OverviewPage.tsx`, `RevenuePage.tsx`, `AdoptionPage.tsx`, `AiQualityPage.tsx`, `UsagePage.tsx`, `CostsPage.tsx`

**Interfaces:**
- Consumes: Task 2 (`PageHeader`, `Stat`, `Card`, `Badge`, `Segmented`, `Skeleton`, `ErrorState`, `EmptyState`, `Tip`, `useToast`), Task 4 (`DataTable`, `RangePicker`, `ActionDialog`), Task 1 (`previewResponse`).
- Produces: `chartTheme(): object` (palet seri `['#174B35','#4A7160','#D3A734','#9DB8AA','#6B7A73']`, font Inter 12, grid garis `#E3E8E4`, tooltip kartu putih radius 10 border `--line`, `animationDuration: 600`) dan `initChart(el: HTMLElement): echarts.ECharts` yang memakai tema itu.
- Produces: `renderWithApp(ui: ReactElement)` helper di `pages.smoke.test.tsx` yang menyediakan `QueryClientProvider` + `ToastProvider` dan memasang `fetch` pratinjau (`previewResponse`) tanpa jeda.

Aturan tata letak: `PageHeader` (judul + kontrol periode di `actions`), baris Stat (Overview: MRR sebagai `tone="hero"` dahulu, lalu pabrik aktif mingguan, nota disahkan, tanpa koreksi, biaya per nota, status kuota; tiap Stat tetap menaut ke `overviewLinks` dan `tip` dari `DEFINITIONS`), lalu grafik dalam `Card`, lalu tabel. Memuat → Skeleton berbentuk sama; error → `ErrorState` dengan `refetch`; kosong → `EmptyState`. Input bulan Overview tetap `type="month"` bergaya field. Peringatan (tarif biaya kosong, alarm foto, sampel kecil) → `Badge tone="warn"` atau catatan kecil, bukan teks merah. Form tarif di CostsPage memakai `TextField` + validasi angka (`required()` dan aturan lokal "Harus angka ≥ 0") dan `toast.success('Tarif disimpan')`.

- [ ] **Step 1: Tes gagal** `pages.smoke.test.tsx`: untuk tiap halaman di task ini, render dengan token `'preview'` dan tunggu judulnya (`findByRole('heading', { name })`): Overview "Overview", Revenue "Pendapatan", Adoption "Adopsi", AiQuality "Kualitas AI", Usage "Pemakaian", Costs "Biaya"; tidak ada `role="alert"`. Mock `echarts` (`vi.mock('echarts', …)` dengan `init` yang mengembalikan `{setOption(){}, dispose(){}, resize(){}}`).
- [ ] **Step 2:** `npx vitest run src/pages/pages.smoke` → FAIL (judul/struktur lama berbeda atau komponen belum dipakai).
- [ ] **Step 3:** Implementasi keenam halaman.
- [ ] **Step 4:** `npm test`, `npm run build`. `npm run dev:preview`: screenshot tiap halaman, perbaiki yang janggal.
- [ ] **Step 5: Commit** `feat(admin): halaman analitik dengan sistem desain baru`.

### Task 7: Halaman operasi

**Files:**
- Modify: `TenantsPage.tsx`, `TenantDetailPage.tsx`, `SupportPage.tsx`, `PlansPage.tsx`, `QuotaPage.tsx`, `InvoicesPage.tsx`, `SettingsPage.tsx`, `SystemPage.tsx`, `AuditPage.tsx`
- Modify: `src/pages/pages.smoke.test.tsx` (tambah halaman)

**Interfaces:**
- Consumes: sama dengan Task 6.

Aturan: aksi tulis lewat `ActionDialog` (stepper) dengan `successMessage` yang memakai kata kerja tombolnya (contoh: "Buat tenant" → "Tenant dibuat.", "Suspend" → "Pabrik disuspend.", "Simpan paket" → "Paket disimpan."). Field email (undang anggota, buat tenant) diberi `rules: [required(), email]`. Ganti `notice` teks di TenantDetail dengan toast. Status → `Badge` (aktif `ok`, suspend `danger`, uji coba `neutral`, kuota terlampaui `danger`, mendekati `warn`, tagihan telat `warn`, layanan `failed` `danger`, `not_configured` `neutral`). TenantDetail: kepala berisi nama, badge status, tanggal dibuat, tombol aksi; isi dibagi kartu "Pabrik" (tiap pabrik baris dengan paket, kuota sebagai bar progres tipis berwarna sesuai status, tombol aksi kecil), "Anggota & operator" (DataTable), "Aktivitas" (linimasa audit 20 terbaru: titik + aksi + aktor + waktu relatif). SystemPage: kartu per layanan dengan titik status dan durasi; tombol "Periksa lagi" `loading`. AuditPage: tabel + filter yang ada. SupportPage: tampilkan status izin sebagai linimasa langkah (Diminta → Disetujui pemilik → Dibuka → Berakhir) memakai data status yang ada; jangan ubah `isSupportClosed`/`SUPPORT_CLOSED`.

- [ ] **Step 1: Tes gagal** tambah ke smoke: Tenants "Tenant & pabrik", TenantDetail (judul = nama tenant pertama fixture), Support "Akses support", Plans "Paket", Quota "Kuota", Invoices "Tagihan", Settings "Pengaturan", System "Status sistem", Audit "Log audit". Tambah `it('creating a tenant shows it in the list with a toast')`: klik "Tambah tenant", isi nama + email, lanjut, konfirmasi, tunggu toast "Tenant dibuat." dan baris tenant baru.
- [ ] **Step 2:** `npx vitest run src/pages` → FAIL.
- [ ] **Step 3:** Implementasi kesembilan halaman.
- [ ] **Step 4:** `npm test` (termasuk `SupportPage.test.ts`, `OverviewPage.test.ts` lama), `npm run build`. Screenshot tiap halaman di pratinjau.
- [ ] **Step 5: Commit** `feat(admin): halaman operasi dengan stepper dan status jelas`.

### Task 8: QA menyeluruh dan dokumentasi

**Files:**
- Modify: `docs/admin-dashboard.md` (bagian "Tampilan dan mode pratinjau": cara `npm run dev:preview`, `?screen=`, letak token, aturan komponen)
- Modify: file mana pun di `apps/admin/src` yang perlu dirapikan dari temuan QA

- [ ] **Step 1:** `npm run dev:preview`; buka 3 layar auth + 15 halaman pada lebar 1280 dan 1024. Periksa per layar: tidak ada overflow horizontal di 1024, fokus keyboard terlihat (Tab melewati sidebar → topbar → konten), Ctrl+K berjalan, pill meluncur, skeleton → isi, empty/error state (matikan respon dengan `?fail=1` *(keputusan: fixture membalas 500 untuk semua GET bila `?fail=1`; tambahkan ke `install.ts` di task ini)*), dialog stepper sukses dan gagal.
- [ ] **Step 2:** Perbaiki temuan; screenshot sebelum/sesudah untuk yang berubah.
- [ ] **Step 3:** `npm test`, `npm run build`, `grep -r "example.com" dist/assets` kosong.
- [ ] **Step 4:** Perbarui dokumen.
- [ ] **Step 5: Commit** `docs(admin): panduan tampilan dan mode pratinjau`.
