import { ConflictException } from '@nestjs/common';
import { FactoryAccess } from '../auth/auth.types';
import { DatabaseSession } from '../database/database.service';
import { object, text, uuid } from './production.dto';
import { compareDecimals } from './decimal';
import { sectionDate } from '../documents/kloter-links';

export function parseBatchSource(value: unknown) {
  if (value === undefined) return null;
  const row = object(value, ['documentId','revisionId','block','rowReference']);
  return { documentId: uuid(row.documentId), revisionId: uuid(row.revisionId),
    block: text(row.block,'block',300), rowReference: text(row.rowReference,'rowReference',300) };
}

function read(value: any) { return value?.status === 'READ' ? value.normalized_value : null; }

/** The day of each finish time. More than 12 hours back means past midnight; a smaller step back is only row order. */
export function finishDates(times: Array<string | null>, start: string | null) {
  let day = 0;
  let last: number | null = null;
  return times.map((time) => {
    const [, hour, minute] = /^(\d{2}):(\d{2})$/.exec(time ?? '') ?? [];
    if (!hour || !start || !Number.isFinite(Date.parse(start))) return null;
    const now = Number(hour) * 60 + Number(minute);
    if (last !== null && last - now > 12 * 60) day += 1;
    last = now;
    return new Date(Date.parse(start) + day * 86_400_000).toISOString().slice(0, 10);
  });
}

export async function batchSourceRows(db: DatabaseSession, access: FactoryAccess, lotId: string) {
  // A kloter can continue on another approved sheet under the same code.
  // shortcut: the other sheets are found by scanning the factory's approved pages; index their labels past thousands of pages.
  // Approval rows, rather than current_revision_id, identify the latest officially accepted note.
  const { rows } = await db.query(`SELECT d.id AS "documentId",m.ocr_cane_label AS block,
    p.revision_id AS "revisionId",r.extraction,
    (SELECT jsonb_agg(v.extraction) FROM document_approvals a JOIN document_revisions v ON v.id=a.revision_id
      WHERE a.document_id=d.id) AS "approvedHistory" FROM sobatnira.milling_records m
    JOIN sobatnira.lots l ON l.tenant_id=m.tenant_id AND l.factory_id=m.factory_id AND l.id=m.lot_id
    JOIN source_documents d ON d.factory_id=m.factory_id AND (d.id=m.ocr_document_id
      OR d.document_type='PRODUCTION_NOTE' AND l.display_code=m.ocr_cane_label)
    JOIN LATERAL (SELECT a.revision_id FROM document_approvals a JOIN document_revisions v ON v.id=a.revision_id
      WHERE a.document_id=d.id ORDER BY v.version DESC LIMIT 1) p ON true
    JOIN document_revisions r ON r.id=p.revision_id
    WHERE m.tenant_id=$1 AND m.factory_id=$2 AND m.lot_id=$3 AND NOT m.is_synthetic
      AND (d.id=m.ocr_document_id OR r.extraction->'cane_blocks' @> jsonb_build_array(jsonb_build_object('cane_label',
        jsonb_build_object('status','READ','normalized_value',m.ocr_cane_label))))
    ORDER BY d.id<>m.ocr_document_id,d.created_at`,
    [access.tenantId,access.factoryId,lotId]);
  const result: Record<string, any>[] = [];
  for (const note of rows) {
    const blocks = note.extraction?.cane_blocks;
    if (!Array.isArray(blocks)) continue;
    const matches = blocks.filter((b: any) => read(b.cane_label) === note.block);
    if (matches.length !== 1) throw new ConflictException('Identitas blok nota berubah atau ambigu. Periksa sumber nota.');
    const seen = new Set<string>();
    const batches: any[] = matches[0].batches ?? [];
    const dates = finishDates(batches.map((row) => read(row.cooking?.jam_turun)),
      sectionDate(note.extraction, blocks.indexOf(matches[0])) as string | null);
    for (const [index, row] of batches.entries()) {
      if (typeof row.row_reference !== 'string' || seen.has(row.row_reference))
        throw new ConflictException('Identitas baris nota ambigu. Periksa sumber nota.');
      seen.add(row.row_reference);
      result.push({ source: { documentId: note.documentId, revisionId: note.revisionId,
        block: note.block, rowReference: row.row_reference }, wokNumber: read(row.pan_number),
        physicalWeightKg: row.output?.hasil_kg?.unit === 'kg' ? read(row.output.hasil_kg) : null,
        grade: read(row.output?.grade), finishTime: read(row.cooking?.jam_turun), finishDate: dates[index],
        contentsKg: read(row.cooking?.isi_kg), gamping: row.cooking?.gamping ?? null });
    }
    for (const previous of note.approvedHistory ?? []) {
      const oldBlocks = previous.cane_blocks?.filter((b: any) => read(b.cane_label) === note.block) ?? [];
      // A kloter can join the page after an earlier approval.
      if (oldBlocks.length > 1 || oldBlocks[0]?.batches?.some((r: any) => !seen.has(r.row_reference)))
        throw new ConflictException('Identitas baris nota berubah. Periksa sumber; jangan mencocokkan dari nomor wajan.');
    }
  }
  const existing = (await db.query(`SELECT id,source_document_id,source_block,source_row FROM sobatnira.production_batches
    WHERE tenant_id=$1 AND factory_id=$2 AND lot_id=$3 AND status<>'cancelled' AND source_document_id IS NOT NULL`,
    [access.tenantId,access.factoryId,lotId])).rows;
  return result.map((row): Record<string, any> => ({ ...row, batchId: existing.find(b => b.source_document_id === row.source.documentId
    && b.source_block === row.source.block && b.source_row === row.source.rowReference)?.id ?? null }));
}

export async function assertBatchSource(db: DatabaseSession, access: FactoryAccess, lotId: string,
  source: ReturnType<typeof parseBatchSource>, batchId: string, output: { code: string; weightKg: string }) {
  if (!source) return;
  await db.query('SELECT id FROM source_documents WHERE id=$1 AND factory_id=$2 FOR SHARE', [source.documentId,access.factoryId]);
  const row = (await batchSourceRows(db,access,lotId)).find(r =>
    r.source.documentId === source.documentId && r.source.block === source.block && r.source.rowReference === source.rowReference);
  if (!row || row.source.revisionId !== source.revisionId || (row.batchId && row.batchId !== batchId))
    throw new ConflictException('Sumber nota sudah berubah atau baris sudah digunakan. Muat ulang nota sah.');
  const weight = row.physicalWeightKg;
  if (typeof row.grade !== 'string' || row.grade.trim().toUpperCase() !== output.code ||
      typeof weight !== 'number' || weight <= 0 || !/^\d+(\.\d+)?$/.test(String(weight)) ||
      compareDecimals(String(weight), output.weightKg) !== 0) {
    throw new ConflictException('Pilih GRADE dan HASIL (kg) yang sama dengan baris pada revisi nota sah.');
  }
}
