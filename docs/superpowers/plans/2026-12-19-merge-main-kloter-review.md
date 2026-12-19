# Merge main: Validasi Nota di Halaman Kloter — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Gabungkan `origin/main` ke `feat/staging-demo-env` dengan desain main sebagai acuan. Nota yang dikirim operator muncul di Kloter → Perlu Ditinjau dan disahkan di sana, dan backend staging mengikuti alur data itu.

**Architecture:** Main (commit `b90ade6`) sudah menyediakan alurnya:
- `GET api/v1/mobile/review-tasks?lot_context=true` memberi tiap nota `lot_context {references, unresolved}`.
- App membuat kartu "Kloter menunggu validasi" dari nota penerimaan yang punya kode kloter tetapi belum dibukukan.
- Nota yang belum terhubung tampil di Pengaturan → Nota perlu diperbaiki.

Branch ini tinggal membuang perubahan yang bertentangan dengan alur itu, lalu memastikan data staging (kode kloter dari nota penerimaan, label stiker `SYSTEM_DERIVED`) menghasilkan `lot_context` yang benar.

**Tech Stack:** NestJS (`apps/api`), Flutter (`apps/mobile`), Postgres di Supabase staging.

**Spec:** arahan tim 2026-12-19 di percakapan:
- Ikuti main, jangan paksakan versi branch ini.
- Tidak ada Pekerjaan di Pengaturan.
- Nota kiriman operator langsung masuk ke Kloter → Perlu Ditinjau.
- Validasi dilakukan di halaman itu.
- Keputusan sebelumnya tetap berlaku: Tuntas = semua nota sah.

## Global Constraints

- Saat konflik, file mobile dan dokumen memakai versi main. Kode Dart branch ini tidak dipertahankan bila main sudah mengubah file yang sama.
- Kontrak `lots` tetap: `status` bernilai `'open' | 'closed'`. Tidak ada field baru yang tidak dipakai app main.
- Jangan push atau merge ke main. Jangan sentuh Supabase showcase `vimmrnccaiweovnydybq`. `apps/mobile/pubspec.lock` tidak di-commit.

## Review Focus

- Nota penerimaan yang sudah KIRIM tetapi belum disahkan harus muncul sebagai kartu kloter menunggu validasi. Ini hanya terjadi bila lot belum ada atau lotnya belum punya `intake_records`.
- Nota produksi dengan label stiker `SYSTEM_DERIVED` harus punya `references` berisi kode kloter dan `unresolved=false`. Kalau tidak, nota itu masuk Nota perlu diperbaiki, bukan halaman kloter.
- Kloter yang tebu masuk dan penggilingannya sudah sah, tanpa batch draf dan tanpa nota menunggu, harus muncul di Tuntas.

---

### Task 1: Buang perubahan branch yang bertentangan dengan desain main

**Files:**
- Revert: commit `150c0c3` (tombol Verifikasi di proses kloter). Main memakai `KloterReviewNotes`.
- Modify: `apps/api/src/documents/kloter-code.ts`. Hapus `ensureKloterLot` dan pemanggilannya, karena main menampilkan nota penerimaan yang belum dibukukan sebagai kartu draf.
- Modify: `apps/api/src/lots/lots.repository.ts`. Hapus kolom `pendingIntake` / `pendingMilling`. Pertahankan `lotDone` (Tuntas = semua nota sah).
- Delete: `apps/api/test/kloter-lot.test.cjs`.

- [ ] Step 1: `git revert --no-edit 150c0c3`.
- [ ] Step 2: Edit kedua file API sesuai daftar di atas. `npm run build` harus berjalan tanpa error.
- [ ] Step 3: `npm test` di `apps/api`. Expected: 0 gagal.
- [ ] Step 4: Commit `refactor(api): leave unbooked receipts to the kloter draft cards`.

### Task 2: Merge `origin/main`

- [ ] Step 1: `git merge origin/main`.
- [ ] Step 2: Selesaikan konflik.
  - File mobile, docs, dan tes mobile memakai versi main (`git checkout --theirs`).
  - File API (`ocr-documents.module.ts`, `document_flow.test.cjs`) menggabungkan kedua sisi: endpoint dan parameter `lot_context` dari main tetap ada, dan perubahan OCR/stiker branch ini tidak hilang.
- [ ] Step 3: Jalankan `npm test` di `apps/api`, lalu `flutter analyze` dan `flutter test` di `apps/mobile`. Expected: tidak ada tes gagal, dan analyze tidak menambah error.
- [ ] Step 4: Commit merge.

### Task 3: Data staging sesuai alur main

- [ ] Step 1: Hapus lot backfill `877287f8-70e8-4e67-8131-cd1326ff42a7` (RFN-171126-1A).
  - Lot ini dibuat percobaan sebelumnya dan belum punya intake, milling, atau batch.
  - Hapus dalam transaksi, hanya bila memang tidak ada baris terkait.
- [ ] Step 2: Deploy API dengan `railway up`.
- [ ] Step 3: Panggil `review-tasks?status=PENDING_VALIDATION&lot_context=true&factory_id=…` sebagai admin. Expected:
  - Nota penerimaan `8749ce13` → `references=[{code:'RFN-171126-1A', lot_id:null}]`, `unresolved=false`.
  - Nota produksi `9852EC86` → `references` berisi `RFN-171126-1A`, `unresolved=false`.
  - Kalau nota produksi `unresolved`, perbaiki `kloterLinks` supaya kode yang baru ada di `kloter_codes` dianggap `PENDING`. Tulis tesnya di `test/kloter-links.test.cjs` lebih dulu (RED→GREEN).
- [ ] Step 4: Build web dengan `.tmp/mobile/public-defines.json`, lalu deploy. Cek bundle memuat `lot_context`.
