import { createHash } from 'node:crypto';
import { sectionDate } from '../documents/kloter-links';
import { finishDates } from './batch-sources';

import { DatabaseSession } from '../database/database.service';
type Queryable = Pick<DatabaseSession, 'query'>;

/** Grade prices of the development program (2026-12-20), per kg. */
export const GRADE_PRICES: Record<string, string> = { A: '20000', B: '18000', C: '15000' };

/** A note grade such as "AP" takes the price of its letter. */
export function gradePrice(grade: string | null) {
  const code = grade?.trim().toUpperCase() ?? '';
  return GRADE_PRICES[code] ? { code, price: GRADE_PRICES[code] } :
    GRADE_PRICES[code[0]] ? { code: code[0], price: GRADE_PRICES[code[0]] } : null;
}

/** The same wok row keeps one batch id from the sent note to the official batch. */
export function noteBatchId(documentId: string, block: string, row: string) {
  const hex = createHash('sha256').update(`note-batch:${documentId}:${block}:${row}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function read(value: any) { return value?.status === 'READ' ? value.normalized_value : null; }

export type NoteBatch = {
  id: string; tenant_id: string; factory_id: string; lot_id: string; code: string; wok_number: number;
  occurred_at: string; status: 'draft'; quantity_ml: string; physical_weight_kg: string; is_synthetic: false;
  kind: 'normal'; source_document_id: string; source_revision_id: string; source_block: string; source_row: string;
  hasCorrection: false; fromNote: true; grade: { code: string; price: string } | null;
};

/** Wok rows of one kloter block on a production note: 1 row = 1 batch, nira = isi wajan (kg read as L). */
export function blockBatches(note: { documentId: string; revisionId: string; extraction: any; createdAt: Date | string },
  lot: { tenant_id: string; factory_id: string; id: string; display_code: string }): NoteBatch[] {
  const blocks: any[] = note.extraction?.cane_blocks ?? [];
  const index = blocks.findIndex(block => read(block.cane_label) === lot.display_code);
  if (index < 0) return [];
  const rows: any[] = blocks[index].batches ?? [];
  const dates = finishDates(rows.map(row => read(row.cooking?.jam_turun)), sectionDate(note.extraction, index) as string | null);
  return rows.flatMap((row, i) => {
    const wok = Number(read(row.pan_number));
    const isi = Number(read(row.cooking?.isi_kg));
    const hasil = Number(read(row.output?.hasil_kg));
    if (typeof row.row_reference !== 'string' || !Number.isSafeInteger(wok) || wok < 1 || !(isi > 0) || !(hasil > 0)) return [];
    const time = read(row.cooking?.jam_turun);
    const occurred = dates[i] && time ? new Date(`${dates[i]}T${time}:00+07:00`) : new Date(note.createdAt);
    return [{ id: noteBatchId(note.documentId, lot.display_code, row.row_reference), tenant_id: lot.tenant_id,
      factory_id: lot.factory_id, lot_id: lot.id, code: `${lot.display_code}-B${wok}`, wok_number: wok,
      occurred_at: occurred.toISOString(), status: 'draft' as const, quantity_ml: String(isi * 1000),
      physical_weight_kg: String(hasil), is_synthetic: false as const, kind: 'normal' as const,
      source_document_id: note.documentId, source_revision_id: note.revisionId, source_block: lot.display_code,
      source_row: row.row_reference, hasCorrection: false as const, fromNote: true as const,
      grade: gradePrice(read(row.output?.grade)) }];
  });
}

/**
 * Batches of a kloter read from its sent production notes, for rows with no official batch yet.
 * shortcut: scans the factory's sent production notes per request; index note labels past thousands of notes.
 */
export async function noteBatches(db: Queryable, factoryId: string, lotId?: string): Promise<NoteBatch[]> {
  const { rows: lots } = await db.query<{ tenant_id: string; factory_id: string; id: string; display_code: string }>(
    `SELECT tenant_id,factory_id,id,display_code FROM sobatnira.lots WHERE factory_id=$1 AND ($2::uuid IS NULL OR id=$2)
      AND display_code IS NOT NULL`, [factoryId, lotId ?? null]);
  if (!lots.length) return [];
  const { rows: notes } = await db.query<{ documentId: string; revisionId: string; extraction: any; createdAt: Date }>(
    `SELECT d.id AS "documentId",r.id AS "revisionId",r.extraction,d.created_at AS "createdAt"
      FROM source_documents d JOIN document_revisions r ON r.id=d.current_revision_id
      WHERE d.factory_id=$1 AND d.document_type='PRODUCTION_NOTE' AND r.operator_status='CONFIRMED'
      ORDER BY d.created_at`, [factoryId]);
  const { rows: official } = await db.query<{ id: string; source_document_id: string | null; source_row: string | null; lot_id: string }>(
    `SELECT id,source_document_id,source_row,lot_id FROM sobatnira.production_batches
      WHERE factory_id=$1 AND ($2::uuid IS NULL OR lot_id=$2) AND status<>'cancelled'`, [factoryId, lotId ?? null]);
  return lots.flatMap(lot => notes.flatMap(note => blockBatches(note, lot))).filter(batch => !official.some(row =>
    row.id === batch.id || row.lot_id === batch.lot_id && row.source_document_id === batch.source_document_id
      && row.source_row === batch.source_row));
}

/** At milling approval the admin's rows become official draft batches; rows without a priced grade stay on the note. */
export async function createNoteBatches(db: Queryable, actor: { tenantId: string; factoryId: string; userId: string },
  note: { documentId: string; revisionId: string; extraction: any }, lotId: string, caneLabel: string, millingAt: string) {
  const batches = blockBatches({ ...note, createdAt: millingAt },
    { tenant_id: actor.tenantId, factory_id: actor.factoryId, id: lotId, display_code: caneLabel });
  let created = 0;
  for (const { grade, hasCorrection, fromNote, status, ...batch } of batches) {
    if (!grade) continue;
    const occurred = Date.parse(batch.occurred_at) < Date.parse(millingAt) ? new Date(millingAt).toISOString() : batch.occurred_at;
    const values = { ...batch, occurred_at: occurred, created_by: actor.userId, master_references: null };
    const hash = createHash('sha256').update(JSON.stringify(values)).digest('hex');
    await db.query('SELECT * FROM sobatnira.api_create_batch($1,$2,$3,$4)',
      [JSON.stringify({ ...values, input_hash: hash }), grade.code, batch.physical_weight_kg, grade.price]);
    created++;
  }
  return created;
}
