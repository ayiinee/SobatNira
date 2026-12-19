import { Field, Issue, Note } from './contracts';
import { nearlySameSupplier, supplierKey } from './kloter-code';
import { codeKey, jakartaDay, Queryable, sectionDate } from './kloter-links';
import { joinSections } from './revisions';

/** A truck receipt of the factory; code is null until the operator confirms it. */
export type Receipt = { document_id: string; code: string | null; receipt_date: string; supplier: string;
  net_weight_kg: number | null; cane_type: string | null; brix: number | null };
type Sticker = Record<'receipt_date' | 'supplier_name' | 'brix' | 'cane_type' | 'net_weight_kg', Field>;
type Block = { cane_label: Field; sticker?: Sticker; section?: Record<string, Field> };
type Match = { status: 'SURE' | 'DOUBTFUL' | 'UNCONFIRMED' | 'NONE'; best?: Receipt; candidates: Receipt[] };

const DAY = 86_400_000;
const STICKER_ISSUES = new Set(['STICKER_DOUBTFUL', 'RECEIPT_NOT_CONFIRMED', 'STICKER_RECEIPT_NOT_FOUND']);
const read = (field?: Field) => field?.status === 'READ' ? field.normalized_value : null;

function oneDigitApart(a: number, b: number) {
  const [left, right] = [String(a), String(b)];
  return left.length === right.length && [...left].filter((digit, index) => digit !== right[index]).length === 1;
}

function score(sticker: Sticker, receipt: Receipt) {
  let points = read(sticker.receipt_date) === receipt.receipt_date ? 3 : 0;
  const weight = read(sticker.net_weight_kg);
  let contradicts = false;
  if (typeof weight === 'number' && receipt.net_weight_kg !== null) {
    if (weight === receipt.net_weight_kg) points += 3;
    else if (oneDigitApart(weight, receipt.net_weight_kg)) points += 1;
    else contradicts = true;
  }
  // A doubtful name still helps: it only adds to what the date and weight prove.
  const supplier = read(sticker.supplier_name) ?? sticker.supplier_name.raw_value;
  if (typeof supplier === 'string' && supplierKey(supplier)) {
    points += supplierKey(supplier) === supplierKey(receipt.supplier) ? 2 : nearlySameSupplier(supplier, receipt.supplier) ? 1 : 0;
  }
  const type = codeKey(read(sticker.cane_type)), brix = read(sticker.brix);
  if (type && type === codeKey(receipt.cane_type)) points += 1;
  if (typeof brix === 'number' && receipt.brix !== null && Math.abs(brix - receipt.brix) < .0501) points += 1;
  return { receipt, points, contradicts };
}

export function matchSticker(sticker: Sticker, receipts: Receipt[]): Match {
  const same = (a: Receipt, b: Receipt) => a.receipt_date === b.receipt_date && a.net_weight_kg === b.net_weight_kg &&
    supplierKey(a.supplier) === supplierKey(b.supplier);
  // A second photo of a confirmed receipt is not another delivery.
  const deliveries = receipts.filter(item => item.code || !receipts.some(other => other.code && same(item, other)));
  const ranked = deliveries.map(receipt => score(sticker, receipt)).filter(({ points }) => points >= 4)
    .sort((a, b) => b.points - a.points || Number(!a.receipt.code) - Number(!b.receipt.code));
  const [first, second] = ranked;
  const candidates = ranked.filter(({ receipt }) => receipt.code).slice(0, 3).map(({ receipt }) => receipt);
  if (!first) return { status: 'NONE', candidates };
  if (!first.receipt.code) return { status: 'UNCONFIRMED', best: first.receipt, candidates };
  // A clearly different weight may be another truck whose receipt was never sent.
  const sure = first.points >= 7 && !first.contradicts && first.points - (second?.points ?? 0) >= 2;
  return { status: sure ? 'SURE' : 'DOUBTFUL', best: first.receipt, candidates };
}

/** Finds the receipt behind every sticker and writes its kloter code into the section's label. */
/** A kloter of a stickered section is found from its receipt (blueprint OCR, 2026-12-19); OCR text in that place is dropped. */
export function ignoreStickerLabelReading(note: Note, issues: Issue[]): Issue[] {
  const dropped = new Set<string>();
  (note.cane_blocks as Block[]).forEach((block, index) => {
    const label = block.cane_label;
    if (!block.sticker || !label || ['SYSTEM_DERIVED', 'OPERATOR_CORRECTION', 'ADMIN_CORRECTION'].includes(label.source)) return;
    Object.assign(label, { status: 'NOT_PRESENT', raw_value: null, normalized_value: null, confidence: null, evidence: [] });
    delete label.alternatives;
    dropped.add(`cane_blocks.${index}.cane_label`);
  });
  const kept = (list: Issue[]) => list.filter(issue => !issue.field_path || !dropped.has(issue.field_path));
  if (Array.isArray(note.issues)) note.issues = kept(note.issues);
  return kept(issues);
}

export async function resolveStickers(db: Queryable, factoryId: string, note: Note, issues: Issue[]): Promise<Issue[]> {
  const blocks = note.cane_blocks as Block[];
  const open = (block: Block) => !!block.sticker && read(block.cane_label) === null;
  if (!blocks.some(open)) return issues;
  const { rows } = await db.query<Receipt>(`SELECT d.id AS document_id,h->'arrival_date'->>'normalized_value' AS receipt_date,
      COALESCE(k.code,CASE WHEN h->'kloter_code'->>'status'='READ' AND r.operator_status<>'PENDING'
        THEN h->'kloter_code'->>'normalized_value' END,l.display_code) AS code,
      h->'supplier_name'->>'normalized_value' AS supplier,(h->'net_weight_kg'->>'normalized_value')::float8 AS net_weight_kg,
      h->'cane_type'->>'normalized_value' AS cane_type,(h->'brix'->>'normalized_value')::float8 AS brix
    FROM source_documents d JOIN document_revisions r ON r.id=d.current_revision_id
    CROSS JOIN LATERAL (SELECT r.extraction->'header' AS h) x LEFT JOIN kloter_codes k ON k.document_id=d.id
    LEFT JOIN sobatnira.intake_records i ON i.factory_id=d.factory_id AND i.ocr_document_id=d.id
    LEFT JOIN sobatnira.lots l ON l.tenant_id=i.tenant_id AND l.factory_id=i.factory_id AND l.id=i.lot_id
    WHERE d.factory_id=$1 AND d.document_type='TRUCK_ARRIVAL_NOTE' AND (k.code IS NOT NULL OR r.operator_status='PENDING'
        OR h->'kloter_code'->>'status'='READ' OR l.display_code IS NOT NULL)
      AND h->'arrival_date'->>'status'='READ' AND h->'supplier_name'->>'status'='READ'`, [factoryId]);
  const matches = blocks.map((block, index) => {
    if (!block.sticker || !open(block)) return null;
    const day = Date.parse(String(sectionDate(note, index) ?? jakartaDay(new Date())));
    // Without its own day the section may be cooked later than the day it borrows.
    const earliest = read(block.section?.production_date) === null ? -30 * DAY : 0;
    return matchSticker(block.sticker, rows.filter(({ receipt_date }) => {
      const age = day - Date.parse(receipt_date);
      return age >= earliest && age <= 30 * DAY;
    }));
  });
  const found: Issue[] = [];
  const asked = new Set(blocks.flatMap((block, index) => open(block) ? [`cane_blocks.${index}.cane_label`] : []));
  for (const [index, match] of matches.entries()) {
    if (!match) continue;
    const block = blocks[index], label = block.cane_label;
    const path = { field_path: `cane_blocks.${index}.cane_label`, severity: 'WARNING' as const };
    // The same sticker on two sections is one kloter; a sticker without the same weight may be another truck.
    const shared = matches.some((other, place) => place !== index && other?.status === 'SURE' && other.best === match.best) ||
      blocks.some((other, place) => !matches[place] && match.best?.code && read(other.cane_label) === match.best.code);
    delete label.alternatives;
    label.normalized_value = null;
    if (match.status === 'SURE' && (!shared || read(block.sticker!.net_weight_kg) === match.best!.net_weight_kg)) {
      Object.assign(label, { status: 'READ', normalized_value: match.best!.code, source: 'SYSTEM_DERIVED', confidence: null });
    } else if (match.status === 'SURE' || match.status === 'DOUBTFUL') {
      label.status = 'AMBIGUOUS';
      label.alternatives = match.candidates.map(({ code }) => ({ value: code, source: 'SYSTEM_DERIVED', confidence: null }));
      found.push({ ...path, code: 'STICKER_DOUBTFUL', message: 'Nota tempel cocok dengan lebih dari satu kemungkinan.', receipts: match.candidates });
    } else {
      label.status = 'ILLEGIBLE';
      found.push(match.status === 'UNCONFIRMED'
        ? { ...path, code: 'RECEIPT_NOT_CONFIRMED', message: 'Nota penerimaan untuk nota tempel ini belum dikirim.', receipts: [match.best!] }
        : { ...path, code: 'STICKER_RECEIPT_NOT_FOUND', message: 'Nota penerimaan untuk nota tempel ini belum ada.' });
    }
  }
  return joinSections(note, [...issues.filter(issue => !STICKER_ISSUES.has(issue.code) || !asked.has(issue.field_path!)), ...found]);
}

/** The official spelling of a kloter code typed by hand, or the text itself when the factory has no such code. */
// TGL. PROD. printed on the pasted sticker is the production date of its rows (factory rule, 2026-12-19).
// The handwritten TGL column often holds only the day, so an unclear page date takes the sticker date.
export function stickerProductionDate(note: Note, issues: Issue[]): Issue[] {
  const blocks = (note.cane_blocks ?? []) as { sticker?: Record<string, Field>; section?: Record<string, Field> }[];
  const dateOf = (block: (typeof blocks)[number]) => {
    const field = block.sticker?.receipt_date;
    return field?.status === 'READ' && typeof field.normalized_value === 'string' ? field.normalized_value : null;
  };
  const filled = new Set<string>();
  const fill = (field: Field | undefined, date: string | null, path: string) => {
    if (!field || !date || field.status === 'READ') return;
    Object.assign(field, { status: 'READ', normalized_value: date, source: 'SYSTEM_DERIVED', confidence: null });
    delete field.alternatives;
    filled.add(path);
  };
  blocks.forEach((block, index) => fill(block.section?.production_date, dateOf(block), `cane_blocks.${index}.section.production_date`));
  const dates = new Set(blocks.map(dateOf).filter(date => date !== null));
  if (dates.size === 1 && blocks.every(block => !block.sticker || dateOf(block))) {
    fill((note.header as Record<string, Field> | undefined)?.production_date, [...dates][0], 'header.production_date');
  }
  const open = (list: Issue[]) => list.filter(issue => !issue.field_path || !filled.has(issue.field_path));
  if (Array.isArray(note.issues)) note.issues = open(note.issues);
  return open(issues);
}

export async function officialCode(db: Queryable, factoryId: string, value: unknown) {
  if (typeof value !== 'string' || !codeKey(value)) return value;
  const { rows: [known] } = await db.query<{ code: string }>(`SELECT code FROM kloter_codes
    WHERE factory_id=$1 AND replace(code,'-','')=$2`, [factoryId, codeKey(value)]);
  return known?.code ?? value;
}
