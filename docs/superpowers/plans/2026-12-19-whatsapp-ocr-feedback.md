# Ringkasan OCR WhatsApp dan foto bertanda — Rencana Implementasi

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ringkasan OCR di WhatsApp mudah dibaca. Sebelum teksnya, bot mengirim foto nota yang diberi kotak warna (ringkasan dan zoom pertanyaan).

**Architecture:** Teks disusun ulang di `operator-copy.mjs`. API membuat JPEG bertanda dari foto asli dan bukti OCR lewat modul `sharp` baru, lalu menyajikannya di endpoint internal WhatsApp. Bridge mengunduh gambar itu dan mengirimnya dengan `sendMedia` sebelum teks. Kegagalan gambar tidak memengaruhi teks.

**Tech Stack:** NestJS, `sharp` 0.35.5, OpenClaw plugin (ESM), `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-19-whatsapp-ocr-feedback-design.md`

## Global Constraints

- Bukti: `evidence[].bbox = [x, y, w, h]`, `coordinate_space = 'ORIGINAL_IMAGE_NORMALIZED'`, pada sumbu piksel mentah. Kotak digambar di sumbu mentah, lalu gambar akhir diputar sesuai EXIF.
- Warna kotak: hijau `#16a34a` 3 px, kuning `#eab308` 5 px, merah `#dc2626` 5 px. Zoom pertanyaan memakai kuning 6 px.
- Overview: margin 4%, lebar maksimal 1280 px. Zoom: 3× lebar × 4× tinggi kotak, minimal 30% lebar foto, lebar maksimal 1024 px. Keluaran JPEG kualitas 80.
- Font teks di gambar: `apps/api/assets/fonts/Inter-Regular.ttf`, lewat `fontfile` input teks `sharp`.
- Ragu = sumber `PADDLE_OCR`/`GEMINI_REREAD` dengan `confidence < 0.9`. Tidak terbaca = status bukan `READ`, `BLANK`, `NOT_YET_FILLED`, atau `NOT_PRESENT`, atau `normalized_value == null`.
- Penanda teks: 🟡 ragu, 🔴 tidak terbaca. Tidak ada `_miring_` di ringkasan OCR. Perintah operator tidak berubah.
- Pekerjaan gambar berjalan di `imageWork.run`. Integritas foto diperiksa dengan sha256 dan ukuran dari `media_assets`.
- Hanya kiriman teks yang menentukan `SENT`. Gambar bersifat best-effort, dicatat lewat `observe({ event: 'whatsapp_notice_preview', ... })`.

## Review Focus

1. Bukti dengan `asset_id` milik foto lain (revisi dari foto ulang): hanya kotak dengan `asset_id` = aset revisi yang digambar. Tes ada di Task 2.
2. Pertanyaan pada kolom tanpa bukti: zoom 404, overview dan teks tetap terkirim. Tes ada di Task 2 dan Task 4.
3. Foto dengan EXIF orientation 6: hasil tegak (lebar < tinggi untuk sumber landscape mentah), dan kotak tetap di objeknya. Tes ada di Task 2.
4. Endpoint gambar dipanggil dengan nomor operator lain: ditolak seperti status revisi. Tes ada di Task 3.
5. `sendMedia` melempar error atau unduhan gambar timeout: teks tetap `SENT` dan notice di-ack sekali. Tes ada di Task 4.

---

### Task 1: Teks ringkasan baru

**Files:**
- Modify: `apps/api/integrations/openclaw/operator-copy.mjs` (`cell`, `questionLines`, `productionBody`, `truckBody`, `summary`, konstanta `retake`)
- Test: `apps/api/test/operator-copy.test.cjs`. Perbarui juga ekspektasi teks di `test/document_flow.test.cjs`, `test/blueprint-flow.test.cjs`, dan `test/whatsapp-delivery.test.cjs` yang mencocokkan ringkasan.

**Interfaces:**
- Produces: `export function fieldTone(field) -> 'ok' | 'unsure' | 'unread' | null`. Nilai `null` untuk `NOT_PRESENT`, `BLANK`, `NOT_YET_FILLED`. Task 2 memakai aturan yang sama di TypeScript. Tes Task 2 membandingkan keduanya pada fixture yang sama.
- `summary(revision, opts)` tetap `string`, tanda tangannya tidak berubah.

- [ ] **Step 1: Tulis tes gagal** `production summary marks unsure and unread values with colours and drops italics`. Buat nota dengan `page(...)` berisi 3 baris dengan detail sama, satu `hasil_kg` ber-confidence 0.5 dari `PADDLE_OCR`, satu `pan_number` berstatus `UNREADABLE`, dan `production_date` tidak terbaca dengan `pending_question` `header.production_date` (`question_count: 4`, kandidat `['17 u','17']`). Assert:
  - `!/_[^_\n]+_/.test(text)`;
  - teks memuat `'Tanggal 🔴'`, `'Wajan 🔴'`, `'257 kg 🟡'`, `'Semua baris: Brix'`, `'🟡 ragu  🔴 tidak terbaca'`, `'━━━━━━━━━━'`, `'❓ *Pertanyaan 1 dari 4: Tanggal produksi*'`;
  - teks tidak memuat `'⚠️'` atau `' ❓'` di baris data.
- [ ] **Step 2: Tulis tes gagal** `rows with different details keep their own detail line`. Dua baris dengan Brix berbeda: assert tidak ada `'Semua baris'`, dan ada dua baris yang diawali spasi dan memuat `'Brix'`.
- [ ] **Step 3: Jalankan.** `cd apps/api; npm run build; node --test test/operator-copy.test.cjs`. Expected: dua tes baru FAIL.
- [ ] **Step 4: Implementasi** sesuai contoh teks di spec.
  - `cell` memakai `fieldTone`: `unread` menjadi `🔴`, `unsure` menjadi nilai + ` 🟡`.
  - Judul: `🏭 *Nota Produksi* · #REF` dan `🚚 *Nota Kedatangan Truk* · #REF`, satu baris.
  - `Kloter dari nota tempel` dipakai bila stiker tanpa label kloter. `Hasil masak` menjadi judul daftar baris.
  - Detail digabung per kloter bila semua baris sama.
  - Legenda hanya bila ada 🟡 atau 🔴.
  - Blok pertanyaan diawali `''`, `'━━━━━━━━━━'`, lalu judul `❓ *Pertanyaan N dari M: <label>*`. N/M dihilangkan bila `question_count <= 1`.
  - Teks `retake`: `📷 Foto buram? Balas foto nota dengan foto baru + *FOTO ULANG*`.
  - Hapus semua `_..._` di fungsi ringkasan.
- [ ] **Step 5: Perbarui ekspektasi lama** di empat file tes agar cocok dengan teks baru. Jangan ubah perilaku selain teks.
- [ ] **Step 6: Jalankan.** `npm test`. Expected: semua PASS.
- [ ] **Step 7: Commit** `feat(api): make WhatsApp OCR summary easier to read`.

### Task 2: Pembuat gambar bertanda

**Files:**
- Create: `apps/api/src/documents/notice-preview.ts`
- Test: `apps/api/test/notice-preview.test.cjs`

**Interfaces:**
- Consumes: `Note`, `Field`, `Evidence` dari `src/documents/contracts.ts`. `imageWork` dari `src/evidence/image-work.ts`.
- Produces:
  - `export type PreviewView = 'overview' | 'question'`
  - `export type PreviewBox = { bbox: [number, number, number, number]; tone: 'ok' | 'unsure' | 'unread' | 'focus'; label?: string }`
  - `export function previewBoxes(note: Note, assetId: string, view: PreviewView, questionPath?: string | null): PreviewBox[]`. Daftar kosong berarti tidak ada gambar. Untuk `overview`, `label` = nomor baris global pada kotak `pan_number`.
  - `export async function renderPreview(bytes: Buffer, boxes: PreviewBox[], view: PreviewView): Promise<Buffer>` mengembalikan JPEG.

- [ ] **Step 1: Tulis tes gagal** `previewBoxes keeps only evidence of the revision asset and tones like the text`. Pakai nota fixture dengan bukti di aset `A` dan satu kolom di aset `B`. Assert:
  - tidak ada kotak dari `B`;
  - tone tiap kotak = `fieldTone` dari `operator-copy.mjs` untuk field yang sama;
  - kotak `pan_number` baris ke-2 punya `label: '2'`.
- [ ] **Step 2: Tulis tes gagal** `question view focuses the pending field and is empty without evidence`.
  - `previewBoxes(note,'A','question','header.production_date')` menghasilkan satu kotak `tone: 'focus'`.
  - Field tanpa bukti menghasilkan `[]`.
  - Path `cane_blocks.0.cane_label` tanpa bukti label, tetapi dengan bukti stiker, menghasilkan satu kotak gabungan.
- [ ] **Step 3: Tulis tes gagal** `renderPreview crops, colours and orients`.
  - Buat PNG putih 2000×1000 dengan `sharp({create})` dan satu kotak `ok` di `[0.4,0.4,0.1,0.1]`.
  - Assert hasil berupa JPEG dengan lebar ≤ 1280.
  - Assert piksel di tepi kotak hijau: kanal G > R dan G > B. Hitung posisinya dari crop dengan margin 4%.
  - Ulangi dengan sumber berisi EXIF `orientation: 6` (`withMetadata({orientation:6})`). Assert tinggi hasil > lebar.
  - View `question` menghasilkan lebar ≤ 1024.
- [ ] **Step 4: Jalankan.** `npm run build; node --test test/notice-preview.test.cjs`. Expected: FAIL, modul belum ada.
- [ ] **Step 5: Implementasi.**
  - `previewBoxes` menelusuri field seperti `rowsOf`/`rowNumber` di `operator-copy.mjs`.
  - `renderPreview`:
    1. Baca metadata.
    2. Hitung area crop di sumbu mentah sesuai Global Constraints.
    3. `extract` area itu.
    4. Composite SVG `rect` tanpa isi. Ketebalan dikalikan rasio skala supaya tebal akhir sesuai spec.
    5. Composite lencana label dari input teks `sharp` dengan `fontfile`.
    6. `resize`, lalu putar/balik sesuai `orientation` 1–8, lalu `jpeg({quality:80})`.
  - Bungkus dengan `imageWork.run`, `limitInputPixels: MAX_EVIDENCE_PIXELS`, dan `.timeout({seconds:10})`.
- [ ] **Step 6: Jalankan** tes yang sama. Expected: PASS.
- [ ] **Step 7: Commit** `feat(api): render marked OCR preview images`.

### Task 3: Endpoint gambar

**Files:**
- Modify: `apps/api/src/documents/intake.ts` (class `Intake`: metode baru)
- Modify: `apps/api/src/documents/ocr-documents.module.ts` (`WhatsAppController`)
- Test: `apps/api/test/whatsapp-preview.test.cjs`. Ikuti setup DB dan fixture `test/whatsapp-status.test.cjs`, yang memanggil `Intake.status`.

**Interfaces:**
- Consumes: `previewBoxes`, `renderPreview`, `PreviewView` dari Task 2. `Intake.status(phone, documentId, revisionId)` untuk otorisasi dan revisi. `MediaStorage.read(key)`.
- Produces:
  - `Intake.preview(phone: string, documentId: string, revisionId: string, view: PreviewView): Promise<Buffer | null>`
  - Rute `GET internal/v1/whatsapp/documents/:documentId/revisions/:revisionId/preview?view=overview|question`: 200 `image/jpeg` dengan `Cache-Control: private, no-store`; 404 bila `null`; 400 bila view tidak dikenal; 503 bila integritas gagal.

- [ ] **Step 1: Tulis tes gagal** `operator gets an overview preview of their own revision`. Pakai revisi fixture dengan foto sintetis dan bukti. Assert:
  - `Intake.preview(phone, doc, rev, 'overview')` menghasilkan Buffer yang diawali `ff d8`;
  - nomor operator lain ditolak dengan error yang sama seperti `status`;
  - `'question'` tanpa `pending_question` menghasilkan `null`.
- [ ] **Step 2: Tulis tes gagal** `preview refuses a photo whose bytes no longer match`. Ubah byte di storage. Assert ditolak dengan `ServiceUnavailableException`.
- [ ] **Step 3: Jalankan.** `npm run build; node --test test/whatsapp-preview.test.cjs`. Expected: FAIL.
- [ ] **Step 4: Implementasi.**
  - Panggil `status()` dulu untuk otorisasi dan untuk mendapat `extraction` serta `pending_question`.
  - Ambil aset lewat `document_revisions.submission_id → document_submissions.media_asset_id → media_assets`.
  - `read` byte, periksa sha256 dan ukuran, lalu `previewBoxes`. Hasil kosong berarti `null`. Selain itu panggil `renderPreview`.
  - Controller memvalidasi `view` dan memakai `requireUuid`.
- [ ] **Step 5: Jalankan** tes yang sama, lalu `npm test`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(api): serve marked OCR preview to the WhatsApp bridge`.

### Task 4: Bridge mengirim gambar sebelum teks

**Files:**
- Modify: `apps/api/integrations/openclaw/index.mjs` (`createBridge`: fungsi `preview`, `deliverNotice(send, sendMedia)`, dan wiring di `register` sekitar baris 471–481)
- Test: `apps/api/test/whatsapp-notice-preview.test.cjs`. Ikuti pola `createBridge({ request })` palsu di `test/cutover-protocol.test.cjs`.

**Interfaces:**
- Consumes: rute dari Task 3.
- Produces:
  - `deliverNotice(send, sendMedia?)`. Tanpa `sendMedia`, perilakunya sama seperti sekarang.
  - `sendMedia({ to, text, replyToId, path, folder })` mengembalikan id pesan. Tanda tangannya sudah ada di `register`.

- [ ] **Step 1: Tulis tes gagal** `OCR notice sends overview and question images before the text`.
  - Siapkan `request` palsu untuk protocol, claim (notice `OCR_RESULT`), status (revisi dengan `pending_question`), `begin` (`ready: true`), preview `overview` dan `question` (200 JPEG kecil), lalu `result`.
  - Rekam urutan panggilan `sendMedia`, `send`, dan `result`.
  - Assert urutan `sendMedia(overview)`, `sendMedia(question)`, `send(teks)`, lalu `result` dengan `outcome: 'SENT'`.
  - Assert `replyToId` sama di ketiga kiriman.
- [ ] **Step 2: Tulis tes gagal** `preview failures never block the text`. Ada tiga kasus:
  - (a) preview 404;
  - (b) `sendMedia` melempar error;
  - (c) preview tidak menjawab sampai `AbortSignal`. Untuk kasus ini, `request` palsu menolak saat sinyal abort, supaya tes tidak menunggu 8 detik.

  Assert tiap kasus mengirim teks sekali dan `result.outcome === 'SENT'`.
- [ ] **Step 3: Jalankan.** `node --test test/whatsapp-notice-preview.test.cjs`. Expected: FAIL.
- [ ] **Step 4: Implementasi.**
  - Gambar hanya dikirim untuk `notice.kind === 'OCR_RESULT'`, setelah `gate.ready`, dan sebelum `send`.
  - Unduh dengan `X-Internal-Service-Token` dan `X-Operator-Phone`, batas waktu 8 detik.
  - Tulis ke `mkdtemp(join(tmpdir(), 'sobatnira-preview-'))` dan hapus setelah selesai.
  - Seluruh blok dibungkus `try/catch`, lalu `observe({ event: 'whatsapp_notice_preview', revisionId, outcome })`.
  - Di `register`, panggil `bridge.deliverNotice(send, sendMedia)`.
- [ ] **Step 5: Jalankan** tes yang sama, lalu `npm test`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(api): send marked OCR photos before the WhatsApp summary`.

### Task 5: Deploy staging dan uji dengan foto asli

**Files:**
- Modify: `docs/staging.md` (satu paragraf: bridge VPS memuat plugin dari direktori `~/sobatnira/plugin-staging`)

- [ ] **Step 1: Deploy API.** Dari root worktree: `npx @railway/cli up --ci --service a92261aa-d6b7-4609-8506-5c27fc157017`. Expected: `Deploy complete`, dan `/internal/v1/whatsapp/ready` 200.
- [ ] **Step 2: Perbarui plugin di VPS.**
  - Salin `apps/api/integrations/openclaw/` ke `~/sobatnira/plugin-staging/`, termasuk `node_modules` dari release lama bila plugin membutuhkannya.
  - Backup `~/.openclaw-sobatnira/openclaw.json`, lalu arahkan `plugins.load.paths` ke direktori itu.
  - `systemctl --user restart sobatnira-openclaw`.
  - Expected: log gateway tanpa `notice queue unavailable`, dan Railway menerima `notices/claim` 200.
- [ ] **Step 3: Minta pengguna mengirim satu foto nota produksi** dari WA operator. Expected:
  - WA menerima foto ringkasan, foto zoom (bila ada pertanyaan), lalu teks baru;
  - log Railway mencatat `preview` 200;
  - log gateway mencatat `whatsapp_notice_preview`.
- [ ] **Step 4: Commit** `docs(repo): note staging plugin path on the VPS`.
