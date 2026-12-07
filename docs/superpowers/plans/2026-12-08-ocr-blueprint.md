# Alur OCR sesuai Blueprint Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Foto nota penerimaan menjadi kloter ber-ID, dan foto halaman produksi masuk ke kloter yang benar lewat nota tempel, termasuk bila halaman yang sama difoto berkali-kali.

**Architecture:** FastAPI membaca struktur halaman (enam bagian, lima baris, nota tempel) dan mengirim draf. NestJS mencocokkan nota tempel dengan nota penerimaan, mengisi `cane_label` dengan ID kloter, lalu menggabungkan foto ke halaman yang sudah ada. Jalur penggilingan, batch, dan laporan tetap memakai `cane_label`.

**Tech Stack:** Python 3 + PaddleOCR + Pillow, Gemini opsional; NestJS + pg; PostgreSQL; OpenClaw (mjs); Flutter. Tanpa dependensi baru.

**Spec:** `docs/superpowers/specs/2026-12-08-ocr-blueprint-design.md`

## Global Constraints

- `schema_version` tetap `1.0.0`; kolom baru opsional; nota lama tetap sah.
- Bentuk ID `^[A-Z]{3}-\d{6}-\d+[A-Z]$`, unik per pabrik, tidak berubah setelah dibuat.
- Nilai cocok: tanggal 3, berat 3 (beda satu angka 1), pengirim 2 (hampir sama 1), jenis 1, brix 1. Yakin: ≥ 7 dan unggul ≥ 2. Ragu: ≥ 4. Jendela 30 hari.
- Pemasok "hampir sama": jarak edit ≤ 2 dan ≤ 25% panjang nama, hanya bila tepat satu.
- Stok resmi hanya dibukukan saat admin mengesahkan.
- Zona waktu `Asia/Jakarta`. Batas OCR 240 detik.
- `OCR_SECTION_VISION` mati secara bawaan.
- Fixture memakai nama sintetis (`Kebun Makmur`, `Kebun Rejo`). Foto asli, nama mitra, dan angkanya tidak masuk Git.
- Migrasi hanya ke proyek Supabase demo. Build APK tidak dilakukan.

## Review Focus

- Dua truk dari pemasok yang sama pada hari yang sama dengan berat tidak terbaca: sistem bertanya, tidak memilih sendiri (Task 5).
- Dua operator menekan KIRIM bersamaan untuk pengirim dan tanggal yang sama: dua ID berbeda, tidak ada galat (Task 4).
- Foto lama terkirim belakangan karena sinyal: nilai yang lebih baru tidak tertimpa (Task 7).
- Foto kedua memotong bagian atas halaman sehingga nomor urut bagian bergeser: kloter dikenali dari nota tempel, bukan dari nomor bagian (Task 6).
- Kloter yang sudah ditutup mendapat baris baru: pengesahan ditolak dengan alasan jelas, tidak ada stok sebagian (Task 8).

## Susunan file

| File | Tanggung jawab |
| --- | --- |
| `apps/ai/ocr_production_page.py` (baru) | Kolom, bagian, baris, nota tempel dari token dan garis |
| `apps/ai/ocr_section_vision.py` (baru) | Bacaan kedua per bagian dan penggabungannya |
| `apps/api/src/documents/kloter-code.ts` (baru) | Awalan pengirim, pembuatan ID, jam masuk |
| `apps/api/src/documents/sticker-match.ts` (baru) | Nilai kecocokan dan pengisian `cane_label` |
| `apps/api/src/documents/sheet-attach.ts` (baru) | Memilih halaman tujuan dan memindahkan foto |
| `apps/api/migrations/ocr/016_kloter_identity.sql` (baru) | `kloter_codes` |
| `apps/api/migrations/ocr/017_attach_photo_to_sheet.sql` (baru) | Pemindahan foto ke halaman yang sudah ada |
| `apps/api/migrations/045_juice_top_up.sql` (baru) | Beberapa koreksi stok dalam satu revisi |

---

### Task 1: Kontrak nota

**Files:**
- Modify: `docs/ai/schemas/production-note.schema.json`, `docs/ai/schemas/truck-arrival-note.schema.json`, `docs/ai/examples/*.json`
- Modify: `apps/api/src/documents/contracts.ts`, `manual-note.ts`
- Test: `apps/ai/test_ocr.py`, `apps/api/test/blueprint-contract.test.cjs`

**Interfaces:**
- Produces, semuanya opsional. Blok: `slot` (1–6), `section: {production_date, shift, chef}`, `sticker: {receipt_date, supplier_name, brix, cane_type, net_weight_kg}`. Baris: `slot` (1–5), `cooking.isi_previous_kg`, `output.tambah_kg`. Setiap isi `section`, `sticker`, dan dua kolom terakhir berbentuk `Field`.
- Produces: `sticker.receipt_date.normalized_value` berisi `YYYY-MM-DD`, atau `--DD` bila hanya hari yang tertulis.
- Produces: `OPTIONAL_FIELDS: ReadonlySet<string>` di `contracts.ts` = `brix, gamping, isi_kg, isi_previous_kg, tambah_kg, shift, chef, vehicle_number, receiving_operator`.
- `receiving_operator` tidak lagi wajib pada skema truk.

- [ ] **Step 1: Tulis tes gagal** di kedua layanan: contoh baru sah, contoh lama (dengan `receiving_operator`, tanpa `slot`) tetap sah, `slot: 7` ditolak.

```js
assert.equal(validNote(example, 'PRODUCTION_NOTE'), true);
assert.equal(validNote(legacyTruck, 'TRUCK_ARRIVAL_NOTE'), true);
assert.equal(validNote({ ...example, cane_blocks: [{ ...example.cane_blocks[0], slot: 7 }] }, 'PRODUCTION_NOTE'), false);
```

- [ ] **Step 2: Jalankan** `npm run build && node --test test/blueprint-contract.test.cjs` dari `apps/api`. Expected: FAIL, properti tambahan ditolak.
- [ ] **Step 3: Ubah skema, contoh, dan `OPTIONAL_FIELDS`.** `manualNote` berhenti membuat `receiving_operator`.
- [ ] **Step 4: Jalankan** tes itu dan `uv run --locked python -m unittest test_ocr` dari `apps/ai`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(repo): extend note contract for stickers and page sections`

### Task 2: Halaman sintetis seperti aslinya

**Files:**
- Modify: `apps/ai/render_notes.py`, `apps/ai/synthetic_notes.py`, `apps/api/scripts/seed-showcase.cjs`
- Create: `apps/ai/fixtures/production-page-tokens.json`
- Test: `apps/ai/test_production_page.py`

**Interfaces:**
- Produces: `truck(item)` menggambar enam kolom tabel dan tanda tangan, tanpa KODE KLOTER dan JAM MASUK.
- Produces: `production_page(item) -> Image` ukuran 1240×1860. `item["sections"]` berisi paling banyak enam `{date, shift, chef, sticker: {date, supplier, brix, cane_type, weight}, rows: [{wok, brix, isi, lime, tambah, grade, hasil, time}]}`. Tipe JSON pada stdin menjadi `"production_page"`.
- Produces fixture token, hasil PaddleOCR atas gambar sintetis: `page_2200` (satu kloter) dan `page_2300` (kloter yang sama dan dua kloter baru).

- [ ] **Step 1: Tulis tes gagal**: `production_page` menghasilkan ukuran 1240×1860, dan garis melintasi kolom TEBU tepat tujuh kali.
- [ ] **Step 2: Jalankan** `uv run --locked python -m unittest test_production_page`. Expected: FAIL, fungsi belum ada.
- [ ] **Step 3: Implementasikan**, arahkan `seed-showcase.cjs` ke bentuk baru, lalu hasilkan fixture token dengan PaddleOCR lokal.
- [ ] **Step 4: Jalankan tes.** Expected: PASS. Buka kedua gambar dan bandingkan dengan templat blueprint.
- [ ] **Step 5: Commit** `test(ai): render receipts and full production pages like the factory forms`

### Task 3: Parser halaman produksi

**Files:**
- Create: `apps/ai/ocr_production_page.py`
- Modify: `apps/ai/ocr_parser.py` (`TRUCK`, `normalized`, `read`, `extract`), `apps/ai/ocr_service.py` (`ExtractionRequest`, `read_note`), `apps/ai/ocr_production_integration.py` (`read_layout_note`)
- Modify: `apps/api/src/documents/processing.ts` (`extract`)
- Test: `apps/ai/test_production_page.py`

**Interfaces:**
- Consumes: kontrak Task 1, fixture Task 2.
- Produces: `production_page(tokens, asset, shared, image, captured_on) -> dict | None`, dipanggil sebelum `production_grid` oleh kedua jalur parser. Pada `layout-first`, hasil yang tidak `None` langsung dipakai dengan `metadata["layout_parser"] = "page"`.
- Produces: `match_columns(tokens) -> list[Column] | None`; `section_bounds(image, tebu_x, top) -> list[tuple[float, float]]`; `parse_sticker(tokens, asset, captured_on) -> dict`; `complete_date(text, captured_on) -> str | None`.
- Produces: `ExtractionRequest.captured_on: date | None`. NestJS mengisinya dengan tanggal Jakarta dari `document_revisions.created_at`.

Aturan:
- Judul kolom dicocokkan dengan jarak edit ≤ 2 untuk kata ≥ 4 huruf; `ISI` menerima `I5I, 151, 1SI, IS1`. Halaman diterima bila ≥ 5 judul cocok dengan urutan cetak. Judul yang hilang diisi dari urutan dan jarak kolom tetangganya.
- Garis bagian dicari pada pita kolom TEBU. Baris ditempatkan ke `slot` dari tinggi bagian dibagi lima.
- Foto dengan sisi panjang < 1800 piksel diperbesar 2× sebelum PaddleOCR; koordinat bukti tetap ternormalisasi terhadap foto asli.
- `header.production_date`, `shift`, `chef` disalin dari bagian terisi pertama.
- `cane_label` keluar sebagai `AMBIGUOUS` dengan `raw_value` teks nota tempel; NestJS yang mengisinya.
- Kolom tanpa judul menjadi `grade` bila cocok `AP|BP|CP|GGL`; selain itu masuk `unmapped_cells`.

- [ ] **Step 1: Tulis tes gagal**

```python
def test_pages_keep_one_block_per_sticker(self):
    first, second = self.page("page_2200"), self.page("page_2300")
    self.assertEqual([b["slot"] for b in first["cane_blocks"]], [1])
    self.assertEqual([b["slot"] for b in second["cane_blocks"]], [1, 2, 3])
    sticker = first["cane_blocks"][0]["sticker"]
    self.assertEqual({k: v["normalized_value"] for k, v in sticker.items()},
        {"receipt_date": "2026-09-26", "supplier_name": "Kebun Makmur", "brix": 18.5,
         "cane_type": "BL", "net_weight_kg": 9500})

def test_written_forms(self):
    day = date(2026, 9, 27)
    self.assertEqual(complete_date("26-9-26", day), "2026-09-26")
    self.assertEqual(complete_date("26/9", day), "2026-09-26")
    self.assertEqual(complete_date("31/12", date(2027, 1, 2)), "2026-12-31")
    self.assertEqual(self.cell("isi_kg", "45 + 70"), (115, 45))
    self.assertEqual(self.cell("net_weight_kg", "9.500"), 9500)
    self.assertEqual(self.cell("jam_turun", "19.15"), "19:15")
```

Tambahkan: judul `CAUPIG`, `I5I`, `TAIMBA` tetap dikenali; `18/9500 BL` menjadi `--18`, 9500, `BL`; halaman kosong menghasilkan `None`; nota truk tidak memuat `receiving_operator`, `kloter_code`, dan `arrival_time`.

- [ ] **Step 2: Jalankan** `uv run --locked python -m unittest test_production_page`. Expected: FAIL.
- [ ] **Step 3: Implementasikan** parser, permintaan `captured_on`, dan sambungan kedua jalur.
- [ ] **Step 4: Jalankan** `uv run --locked python -m unittest`. Expected: PASS. Tes lama yang mengharapkan `kloter_code` diganti dengan harapan baru.
- [ ] **Step 5: Ukur tiga foto asli** dari folder di luar Git. Expected: templat satu kloter menghasilkan satu blok; halaman penuh menghasilkan nota, bukan `None`. Catat angka sebenarnya di `docs/internal/`.
- [ ] **Step 6: Commit** `feat(ai): read full production pages by printed section and row`

### Task 4: ID kloter dan jam masuk

**Files:**
- Create: `apps/api/migrations/ocr/016_kloter_identity.sql`, `apps/api/src/documents/kloter-code.ts`
- Modify: `apps/api/src/documents/intake.ts` (`reply`, `status`), `review.ts` (`detail`), `kloter-links.ts`, `operator-readiness.ts`, `processing.ts`
- Modify: `apps/api/scripts/database-runtime-grants.sql`, `database-factory-isolation.sql`
- Test: `apps/api/test/kloter-code.test.cjs`, `apps/api/test/document_flow.test.cjs`

**Interfaces:**
- Produces tabel:

```sql
CREATE TABLE kloter_codes (
  document_id uuid PRIMARY KEY REFERENCES source_documents,
  factory_id uuid NOT NULL,
  code text NOT NULL CHECK (code ~ '^[A-Z]{3}-[0-9]{6}-[0-9]+[A-Z]$'),
  supplier_key text NOT NULL,
  receipt_date date NOT NULL,
  arrived_at timestamptz NOT NULL,
  arrival_estimated boolean NOT NULL,
  operator_id uuid NOT NULL REFERENCES operator_contacts,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (factory_id, code)
);
ALTER TABLE kloter_codes ENABLE ROW LEVEL SECURITY;
```

- Produces: `supplierKey(name: string): string`; `codePrefix(name: string): string`; `arrival(receiptDate: string, confirmedAt: Date): { at: string; estimated: boolean }`; `assignKloterCode(db: PoolClient, input: { documentId; factoryId; operatorId; supplier; receiptDate; confirmedAt }): Promise<Kloter>`; `type Kloter = { code: string; arrived_at: string; arrival_estimated: boolean; operator_name: string }`.
- Produces: `matchSupplier(name: string, masters: string[]): string | null`, dipakai worker pada nota truk. Saat nama diganti, `source` menjadi `SYSTEM_DERIVED`, `raw_value` tetap, dan isu INFO `SUPPLIER_NAME_MATCHED` ditambahkan.
- Produces: `status()` dan `detail()` mengembalikan `kloter: Kloter | null`.
- `kloterLinks` memakai `kloter_codes.code`, lalu `header.kloter_code` untuk nota lama.
- Grant: `sobatnira_app` SELECT, INSERT; `sobatnira_ocr` SELECT pada `kloter_codes` dan `sobatnira.suppliers`. Lingkup layanan `adapter`, `ocr_worker` untuk `kloter_codes` dan `ocr_worker` untuk `suppliers`.

- [ ] **Step 1: Tulis tes gagal**

```js
assert.equal(codePrefix('Kebun Makmur'), 'MKM');
assert.equal(codePrefix('P. Ali'), 'ALI');
assert.equal(codePrefix('Bu Io'), 'IOX');
assert.equal(matchSupplier('Kebun Mokmur', ['Kebun Makmur', 'Kebun Rejo']), 'Kebun Makmur');
assert.equal(matchSupplier('Rojo', ['Rejo', 'Roja']), null);
assert.deepEqual(arrival('2026-09-26', new Date('2026-09-26T07:32:00Z')), { at: '2026-09-26T07:32:00.000Z', estimated: false });
assert.deepEqual(arrival('2026-09-26', new Date('2026-09-28T07:32:00Z')), { at: '2026-09-26T07:32:00.000Z', estimated: true });
```

Tes database: KIRIM pertama `MKM-260926-1A`, kiriman kedua `-2A`, `Kebun Mukmin` pada tanggal sama `-1B`; KIRIM ulang setelah dikembalikan admin memakai ID dan jam lama; dua KIRIM bersamaan menghasilkan dua ID; kode yang sudah ada di `lots.display_code` dilewati; tanggal nota setelah hari ini menghasilkan pertanyaan `FUTURE_DATE`.

- [ ] **Step 2: Jalankan** `npm run build && node --test test/kloter-code.test.cjs`. Expected: FAIL.
- [ ] **Step 3: Implementasikan.** `assignKloterCode` dipanggil di cabang CONFIRM setelah `operator_confirmations`, memegang `pg_advisory_xact_lock` per pabrik, dan memakai `ON CONFLICT (document_id) DO NOTHING`. Huruf dan nomor dihitung dari baris `kloter_codes` pabrik itu.
- [ ] **Step 4: Jalankan** `npm test` dengan `TEST_DATABASE_URL` database lokal. Expected: PASS, tes alur dokumen tidak dilewati.
- [ ] **Step 5: Commit** `feat(api): assign kloter identity when a receipt is confirmed`

### Task 5: Pencocokan nota tempel

**Files:**
- Create: `apps/api/src/documents/sticker-match.ts`
- Modify: `apps/api/src/documents/processing.ts`, `clarifications.ts`, `operator-readiness.ts`, `review.ts` (VALIDATE), `output-evidence.ts`, `lot-candidates.ts`
- Test: `apps/api/test/sticker-match.test.cjs`

**Interfaces:**
- Consumes: `kloter_codes`, `supplierKey`, `OPTIONAL_FIELDS`.
- Produces: `type Receipt = { document_id: string; code: string | null; receipt_date: string; supplier: string; net_weight_kg: number | null; cane_type: string | null; brix: number | null }`.
- Produces: `matchSticker(sticker, receipts: Receipt[]): { status: 'SURE' | 'DOUBTFUL' | 'UNCONFIRMED' | 'NONE'; best?: Receipt; candidates: Receipt[] }`.
- Produces: `resolveStickers(db, factoryId: string, note: Note): Promise<Issue[]>`, dipanggil worker sebelum pencarian halaman.

| Status | `cane_label` | Isu |
| --- | --- | --- |
| SURE | `READ`, ID kloter, `SYSTEM_DERIVED`; `raw_value` dan bukti tetap nota tempel | tidak ada |
| DOUBTFUL | `AMBIGUOUS`, paling banyak tiga `alternatives` berisi ID | `STICKER_DOUBTFUL` dengan `receipts` |
| UNCONFIRMED | `ILLEGIBLE` | `RECEIPT_NOT_CONFIRMED` dengan `document_id` |
| NONE | `ILLEGIBLE` | `STICKER_RECEIPT_NOT_FOUND` |

- [ ] **Step 1: Tulis tes gagal**

```js
const receipt = (code, over = {}) => ({ document_id: code, code, receipt_date: '2026-09-26', supplier: 'Kebun Makmur',
  net_weight_kg: 9500, cane_type: 'BL', brix: 18.5, ...over });
const status = (over, receipts) => matchSticker(sticker(over), receipts).status;
assert.equal(status({}, [receipt('A'), receipt('B', { net_weight_kg: 7400 })]), 'SURE');
assert.equal(status({ supplier_name: 'Kebun Mokmur' }, [receipt('A')]), 'SURE');
assert.equal(status({ net_weight_kg: null }, [receipt('A'), receipt('B', { net_weight_kg: 7400 })]), 'DOUBTFUL');
assert.equal(status({ receipt_date: '--26', supplier_name: null, brix: null }, [receipt('A')]), 'SURE');
assert.equal(status({}, [receipt(null)]), 'UNCONFIRMED');
assert.equal(status({}, [receipt('A', { receipt_date: '2026-09-20', supplier: 'Kebun Rejo', net_weight_kg: 5000 })]), 'NONE');
```

Tambahkan: dua nota tempel di satu halaman yang sama-sama yakin ke satu nota penerimaan menjadi DOUBTFUL; gamping `ILLEGIBLE` tidak menjadi pertanyaan dan tidak menahan VALIDATE; HASIL terbaca dengan grade kosong tidak menghasilkan `OUTPUT_ROW_VERIFICATION_REQUIRED` untuk grade; HASIL `ILLEGIBLE` tetap ditanyakan; wajan dan jam turun yang kosong pada baris ber-HASIL ditanyakan.

- [ ] **Step 2: Jalankan** `npm run build && node --test test/sticker-match.test.cjs`. Expected: FAIL.
- [ ] **Step 3: Implementasikan.** Nota tanpa `sticker` melewati `resolveStickers` tanpa perubahan. `attachIntakeCandidates` hanya dipakai untuk nota tersebut.
- [ ] **Step 4: Jalankan** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): link production sections to receipts by their stickers`

### Task 6: Penggabungan foto yang tahan halaman bertahap

**Files:**
- Modify: `apps/api/src/documents/revisions.ts` (`rowPlan`, `sharesRows`, `mergeProduction`)
- Test: `apps/api/test/production-merge.test.cjs`

**Interfaces:**
- Consumes: `slot` pada baris, `cane_label` berisi ID.
- Produces: `mergeProduction(previous, incoming, bookedLabels)` dengan tanda tangan tetap, dan `hasNews(issues: Issue[]): boolean` yang benar bila ada `REVISION_FIELD_ADDED` atau `REVISION_FIELD_CHANGED`.

Aturan: blok dicocokkan dari `cane_label`, tidak pernah dari `slot` blok. Di dalam blok yang sama, baris dengan `slot` sama adalah baris yang sama, kecuali wajan dan jam turun keduanya terbaca dan keduanya berbeda; itu `ROW_MATCH_REQUIRED`. Blok tanpa label diterima sebagai blok baru bila barisnya tidak berbagi letak atau jangkar dengan blok lama.

- [ ] **Step 1: Tulis tes gagal**

```js
const { note, issues } = mergeProduction(page([makmur]), page([makmur, rejo, unread]));
assert.deepEqual(note.cane_blocks.map(b => b.cane_label.normalized_value), ['MKM-260926-1A', 'REJ-260926-1A', null]);
assert.equal(issues.some(i => i.severity === 'BLOCKER'), false);
assert.equal(hasNews(mergeProduction(page([makmur]), page([makmur])).issues), false);
```

Tambahkan: HASIL yang baru terisi pada `slot` sama mengisi baris lama dan mempertahankan `draft_batch_id`; nilai kosong tidak menghapus nilai lama; halaman terpotong dengan `slot` blok bergeser tetap mencocokkan kloter; `slot` sama dengan wajan dan jam berbeda menghasilkan BLOCKER.

- [ ] **Step 2: Jalankan** `npm run build && node --test test/production-merge.test.cjs`. Expected: FAIL.
- [ ] **Step 3: Implementasikan.**
- [ ] **Step 4: Jalankan** `npm test`. Expected: PASS, termasuk tes penggabungan lama tanpa `slot`.
- [ ] **Step 5: Commit** `feat(api): merge progressive page photos by sticker and printed row`

### Task 7: Mengenali halaman yang sama

**Files:**
- Create: `apps/api/src/documents/sheet-attach.ts`, `apps/api/migrations/ocr/017_attach_photo_to_sheet.sql`
- Modify: `apps/api/src/documents/processing.ts`, `intake.ts` (`sameKloterDrafts`), `apps/api/scripts/database-runtime-grants.sql`
- Test: `apps/api/test/document_flow.test.cjs`

**Interfaces:**
- Consumes: `resolveStickers`, `mergeProduction`, `hasNews`, `sameKloterDrafts`.
- Produces SQL: `attach_photo_to_sheet(p_revision uuid, p_target uuid) RETURNS integer`: versi baru, atau `NULL` bila foto lebih lama atau target sedang diproses. `SECURITY DEFINER`, EXECUTE hanya untuk `sobatnira_ocr`.
- Produces: `attachToSheet(db: PoolClient, work, note: Note): Promise<{ outcome: 'ATTACHED' | 'NOTHING_NEW' | 'ASK' | 'NEW'; documentId: string; version: number; note: Note; issues: Issue[] }>`.

Fungsi SQL, dalam satu transaksi:
1. Kunci kedua dokumen berurutan UUID. Galat bila pabrik berbeda atau revisi tidak sedang diproses. Kembalikan `NULL` bila target `QUEUED`/`PROCESSING`, atau bila `provider_timestamp` foto lebih lama dari foto terakhir target. Worker tidak punya akses baca ke pesan masuk, sehingga pemeriksaan ini berada di fungsi.
2. Kosongkan `current_revision_id` dokumen asal.
3. Naikkan `version` semua revisi asal di atas versi tertinggi target, lalu pindahkan `document_submissions.document_id`. Foreign key komposit revisi, tugas, dan audit diganti menjadi `ON UPDATE CASCADE` oleh migrasi yang sama.
4. Isi `parent_revision_id` dan `current_revision_id` target. Tutup pertanyaan revisi lama dan ubah tugas admin terbuka menjadi `SUPERSEDED`.
5. Perbarui `document_id` pada `whatsapp_inbound_messages.outcome` foto itu. Dokumen asal dibiarkan kosong dan tidak muncul di daftar mana pun karena semuanya bergabung lewat `current_revision_id`.

- [ ] **Step 1: Tulis tes gagal** pada alur dokumen dengan layanan OCR tiruan yang mengembalikan hasil fixture Task 2:
  - foto 22.00 lalu KIRIM, foto 23.00 tanpa caption: satu `source_documents` aktif, versi 2, tiga blok, kloter pertama tidak dobel, tanpa `DOCUMENT_REFERENCE_REQUIRED`;
  - foto 23.00 dari operator lain di pabrik yang sama: hasil sama, dan operator kedua dapat melakukan KIRIM;
  - foto yang isinya sama setelah KIRIM: isu INFO `SHEET_ALREADY_RECORDED`, tugas admin lama tetap `PENDING_VALIDATION`;
  - ID ada di dua halaman, isi bertentangan, atau `provider_timestamp` lebih lama: `DOCUMENT_REFERENCE_REQUIRED`;
  - caption `BARU` tidak pernah digabung;
  - foto yang pernah COBA LAGI pindah bersama kedua revisinya, dan STATUS serta balasan ke foto itu membuka halaman tujuan;
  - pabrik lain dengan ID sama tidak pernah menjadi target.
- [ ] **Step 2: Jalankan** `npm run build && node --test test/document_flow.test.cjs` dengan `TEST_DATABASE_URL`. Expected: FAIL pada kasus pertama.
- [ ] **Step 3: Implementasikan.** `sameKloterDrafts` mengabaikan dokumen dengan `SHEET_ALREADY_RECORDED`.
- [ ] **Step 4: Jalankan** `npm test`, lalu tes yang sama dengan role `sobatnira_ocr` setelah skrip grant. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): attach repeated page photos to the sheet they show`

### Task 8: Pengesahan, tambahan nira, dan sumber batch

**Files:**
- Create: `apps/api/migrations/045_juice_top_up.sql`
- Modify: `apps/api/src/documents/production-milling.ts`, `stock-reconciliation.ts`, `review.ts`, `apps/api/src/production/batch-sources.ts`, `apps/api/src/production/insights.ts`
- Test: `apps/api/test/juice-suggestion.test.cjs`, `apps/api/test/document_flow.test.cjs`, `apps/api/test/integration/batch-sources-database.test.cjs`

**Interfaces:**
- Migrasi: `stock_reconciliations` kehilangan `UNIQUE(revision_id)` dan mendapat `UNIQUE(revision_id, lot_id, material)`.
- Produces: `juiceSuggestions(note: Note): Record<string, number>` = jumlah `isi_kg − isi_previous_kg` blok itu ditambah `isi_previous_kg` baris pertama bagian berikutnya. Blok tanpa ISI terbaca tidak mendapat saran. `detail()` mengembalikannya sebagai `juice_suggestions`.
- Produces: VALIDATE menerima `juice_top_ups?: { cane_label: string; added_liters: string }[]`, hanya untuk blok yang sudah dibukukan, dan ikut dalam sidik idempotensi. `StockReconciliation.topUp(db, access, revision, { lotId, addedLiters })` mengunci kloter, menolak kloter tertutup, dan menulis satu baris koreksi positif.
- Produces: `batchSourceRows` menambah `finishDate: string | null` dari tanggal bagian dan aturan mundur > 12 jam.
- `insights.ts` membaca chef dan sif dari `section` blok sumber batch, lalu dari `header`.

- [ ] **Step 1: Tulis tes gagal**: saran 345 untuk ISI `115, 115, 115`; ISI pertama `45 + 70` memberi 70 ke kloter ini dan 45 ke kloter sebelumnya; tambahan 115 L diterima walau nira sudah dipakai; dua kloter ditambah dalam satu pengesahan; kloter tertutup menggagalkan seluruh pengesahan tanpa perubahan stok; tambahan nol atau negatif ditolak; `23:20` lalu `00:40` menghasilkan tanggal berikutnya, sedangkan `19:40` lalu `19:15` tidak.
- [ ] **Step 2: Jalankan** tes itu. Expected: FAIL.
- [ ] **Step 3: Implementasikan.**
- [ ] **Step 4: Jalankan** `npm test`, `npm run test:juice-db`, `npm run test:milling-db`, dan tes sumber batch. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): book added rows and juice on an approved kloter`

### Task 9: Balasan WhatsApp

**Files:**
- Modify: `apps/api/integrations/openclaw/operator-copy.mjs`, `index.mjs`
- Test: `apps/api/test/document_flow.test.cjs` (bagian salinan operator)

**Interfaces:**
- Consumes: `revision.kloter`, isu Task 4–7, `pending_question.candidates`.
- `answerValue(path, raw, question)` menerima nomor pilihan `1`–`3` untuk `cane_label`, titik ribuan (`9.500` menjadi 9500 hanya untuk `net_weight_kg`), dan tahun dua angka.

Salinan yang ditetapkan:

```text
✅ *Tebu masuk tercatat*
🔖 Kloter *MKM-260926-1A*
🕐 Masuk 26 Sep 2026, 14.32 · 9.500 kg

🏷️ *Tulis di nota tempel*
TGL 26-09-26 · Kebun Makmur · Brix 18,5 · BL · 9.500 kg
Admin akan mengesahkan. Saya kabari di sini.
```

```text
🤔 *Nota tempel bagian 2 milik tebu yang mana?*
1. MKM-260926-1A · Kebun Makmur · 26 Sep · 9.500 kg
2. MKM-260926-2A · Kebun Makmur · 26 Sep · 7.400 kg
👉 Ketik nomornya, misalnya *1*
```

```text
📄 *Halaman yang sama, ada tambahan*
🆕 2 kloter baru · 3 baris baru
```

```text
👌 *Sudah tercatat semua*
Tidak ada data baru di foto ini. Tidak perlu KIRIM.
```

- [ ] **Step 1: Tulis tes gagal** untuk keempat salinan; untuk `RECEIPT_NOT_CONFIRMED` dan `STICKER_RECEIPT_NOT_FOUND`; bacaan pemasok yang diganti tampil sebagai `Kebun Makmur (terbaca Kebun Mokmur)`; jam perkiraan tampil dengan `(perkiraan)`; `1` pada pertanyaan berat tetap berarti angka 1; nota lama dengan `kloter_code` tetap terbaca.
- [ ] **Step 2: Jalankan** tes. Expected: FAIL.
- [ ] **Step 3: Implementasikan.** Hapus `kloter_code`, `arrival_time`, dan `receiving_operator` dari contoh dan perintah UBAH untuk nota baru. Perkiraan waktu pada `receipt` menjadi 1–3 menit. Panduan menyebut halaman produksi boleh difoto ulang kapan saja tanpa membalas pesan lama.
- [ ] **Step 4: Jalankan** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): answer operators by what the photo proves`

### Task 10: Isian awal di aplikasi admin

**Files:**
- Modify: `apps/mobile/lib/features/pekerjaan/review_detail_page.dart`, `intake_lot_dialog.dart`, `manual_note_form.dart`
- Modify: layar riwayat dan demo yang menampilkan `receiving_operator`, `kloter_code`, atau `arrival_time`
- Test: `apps/mobile/test/features/pekerjaan/pekerjaan_test.dart`

**Interfaces:**
- Consumes: `task['kloter']`, `task['juice_suggestions']`, `juice_top_ups`.
- `IntakeLotDialog` mendapat `suggestedLiters: num?` dan `topUp: bool`. Pada `topUp`, pilihan kloter terkunci dan hanya liter tambahan yang diisi. Dialog ini muncul bila saran liter lebih besar dari liter yang sudah dibukukan, terisi selisihnya, dan dapat dilewati.

- [ ] **Step 1: Tulis tes gagal**: dialog penerimaan terisi `MKM-260926-1A` dan jam dari `kloter.arrived_at`; nota lama tanpa `kloter` memakai `header`; liter terisi 345 dan dapat diubah; blok yang dibukukan 230 L dengan saran 345 menawarkan tambahan 115; tombol Lewati mengesahkan tanpa tambahan; blok tanpa selisih tidak menampilkan dialog.
- [ ] **Step 2: Jalankan** `flutter test test/features/pekerjaan/pekerjaan_test.dart`. Expected: FAIL.
- [ ] **Step 3: Implementasikan** tanpa mengubah tata letak layar.
- [ ] **Step 4: Jalankan** `flutter analyze` dan `flutter test`. Expected: tanpa masalah, semua lulus.
- [ ] **Step 5: Commit** `feat(mobile): prefill approvals from kloter identity and page totals`

### Task 11: Bacaan kedua per bagian

**Files:**
- Create: `apps/ai/ocr_section_vision.py`
- Modify: `apps/ai/ocr_service.py` (`run_extraction`, `VISION_PROMPT_VERSION`), `.env.example`, `docs/development.md`
- Test: `apps/ai/test_section_vision.py`

**Interfaces:**
- Consumes: blok dengan `slot` dan bukti dari Task 3; `reread`, `vision_error`, `gemini_journal` yang ada.
- Produces: `read_sections(note, image, model, key, observe) -> list[dict | None]`, tiga bersamaan, batas 20 detik, satu potongan per bagian terisi.
- Produces: `reconcile(block, second) -> list[issue]`.

| Keadaan | Hasil |
| --- | --- |
| Kedua bacaan sama | `READ`, `confidence` minimal 0,95 |
| Hanya model visi membaca | `READ`, `GEMINI_REREAD`, `confidence` 0,8 sehingga tampil dengan ⚠️ |
| Berbeda pada isi nota tempel, wajan, jam turun, grade, atau HASIL | `AMBIGUOUS` dengan kedua bacaan |
| Berbeda pada kolom `OPTIONAL_FIELDS` | Bacaan Paddle bila `confidence` ≥ 0,9, selain itu bacaan visi; tampil dengan ⚠️ |
| Model visi menambah baris yang tidak punya tinta | Dibuang |

- [ ] **Step 1: Tulis tes gagal** untuk setiap baris tabel; ditambah: fitur mati tidak mengirim permintaan apa pun; satu bagian habis waktu tidak menggagalkan bagian lain; keluaran di luar skema dibuang; teks perintah di foto diperlakukan sebagai data.
- [ ] **Step 2: Jalankan** `uv run --locked python -m unittest test_section_vision`. Expected: FAIL.
- [ ] **Step 3: Implementasikan.** Aktif hanya bila `OCR_SECTION_VISION=true`, kunci dan model tersedia, dan permintaan tidak menonaktifkan Gemini. Tanda ⚠️ di `operator-copy.mjs` juga berlaku untuk `GEMINI_REREAD`.
- [ ] **Step 4: Jalankan** seluruh tes AI. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ai): add optional second reading per page section`

### Task 12: Uji ujung ke ujung, dokumen, dan rilis demo

**Files:**
- Modify: `apps/ai/fixtures/acceptance/*`, `apps/api/scripts/local-stack.mjs`, `docs/ai/README.md`, `docs/ai/DECISIONS_REQUIRED.md`, `docs/project-overview.md`

- [ ] **Step 1: Jalankan alur lokal** dengan PaddleOCR sungguhan dan data sintetis: tiga nota penerimaan, KIRIM, sahkan; halaman 22.00, KIRIM, sahkan; halaman 23.00, KIRIM, sahkan. Expected: tiga kloter, satu halaman, dua kali penggilingan baru pada pengesahan kedua, tidak ada baris dobel.
- [ ] **Step 2: Ukur ulang tiga foto asli** di luar Git dan bandingkan dengan tabel awal di spec. Laporkan angka apa adanya, termasuk yang tidak mencapai sasaran.
- [ ] **Step 3: Perbarui dokumen.** OQ-001/006/007/008 ditutup sesuai spec bagian 2–5. Enam pertanyaan mitra dicatat terbuka.
- [ ] **Step 4: Jalankan semua pemeriksaan**: `npm test`, `uv run --locked python -m unittest`, `flutter analyze`, `flutter test`. Expected: semua lulus. Commit `docs(repo): record blueprint note flow and open partner questions`.
- [ ] **Step 5: Minta izin Farel** sebelum push, migrasi demo, dan deploy VPS. Pageant harus memuat kunci.
- [ ] **Step 6: Setelah diizinkan**: migrasi 045, 016, dan 017 ke proyek demo, skrip grant bila role terpisah dipakai, rilis API dan AI dari commit yang sama, restart tiga layanan, lalu build web. Rilis sebelumnya disimpan untuk kembali.
- [ ] **Step 7: Verifikasi di demo** dengan nota sintetis lewat WhatsApp. Expected: ID diterima operator dan muncul di aplikasi admin.

## Urutan

Task 1 lebih dulu. Task 2–3 (AI) dan Task 4 (API) dapat berjalan terpisah setelahnya. Task 5 → 6 → 7 → 8 berurutan. Task 9 dan 10 setelah Task 8. Task 11 setelah Task 3 dan tidak menahan rilis. Task 12 terakhir.
