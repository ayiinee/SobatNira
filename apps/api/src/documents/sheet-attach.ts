import { PoolClient } from 'pg';
import { Issue, Note } from './contracts';
import { hasNews, mergeProduction, sharesCooking } from './revisions';
import { sameKloterDrafts } from './intake';

type Photo = { id: string; document_id: string; factory_id: string; version: number };
export type Attachment = { outcome: 'ATTACHED' | 'NOTHING_NEW' | 'ASK' | 'NEW'; documentId: string; version: number; note: Note; issues: Issue[] };

/** Every earlier row was confirmed before, so the operator only needs to see the changes. */
export const PAGE_CONTINUED: Issue = { code: 'PAGE_CONTINUED', severity: 'INFO', message: 'Lanjutan halaman yang sudah dikirim.' };

/** The labels already booked as milling from a page; a merge may not rename them. */
export async function bookedLabels(db: PoolClient, factoryId: string, documentId: string) {
  const { rows } = await db.query<{ ocr_cane_label: string }>(`SELECT ocr_cane_label FROM sobatnira.milling_records
    WHERE factory_id=$1 AND ocr_document_id=$2`, [factoryId, documentId]);
  return new Set(rows.map(row => row.ocr_cane_label));
}

/** Finds the page a new photo shows and continues it. Anything uncertain is left for the operator to decide. */
export async function attachToSheet(db: PoolClient, photo: Photo, note: Note, issues: Issue[]): Promise<Attachment> {
  const own = { documentId: photo.document_id, version: photo.version, note, issues };
  const pages = await sameKloterDrafts(db, photo.factory_id, photo.document_id, note);
  if (!pages.length) return { ...own, outcome: 'NEW' };
  const [page] = pages;
  await db.query('SELECT id FROM source_documents WHERE id=$1 FOR UPDATE', [page]);
  const { rows: revisions } = await db.query<{ extraction: Note; recorded: boolean; current: boolean }>(`SELECT r.extraction,
    r.operator_status<>'PENDING' AS recorded,r.id=d.current_revision_id AS current
    FROM document_revisions r JOIN source_documents d ON d.id=r.document_id
    WHERE r.document_id=$1 AND r.extraction IS NOT NULL
      AND NOT EXISTS (SELECT FROM jsonb_array_elements(r.issues) i WHERE i->>'severity'='BLOCKER')
    ORDER BY r.version DESC`, [page]);
  // Notes without a pasted sticker give too little proof to continue a page unasked.
  const printed = (item?: Note) => (item?.cane_blocks as { sticker?: unknown }[] | undefined)?.some(block => block.sticker);
  if (pages.length > 1 || !printed(note) || !printed(revisions[0]?.extraction)) return { ...own, outcome: 'ASK' };
  // A kloter can continue on the next sheet; only an equal wajan and time prove that this is the same one.
  if (!sharesCooking(revisions[0].extraction, note)) return { ...own, outcome: 'ASK' };
  const merged = mergeProduction(revisions[0].extraction, note, await bookedLabels(db, photo.factory_id, page));
  if (merged.issues.some(({ severity }) => severity === 'BLOCKER')) return { ...own, outcome: 'ASK' };
  const news = hasNews(merged.issues);
  // After a failed or conflicting photo the recorded rows are no longer with the admin and must be confirmed again.
  if (!news && revisions[0].recorded && revisions[0].current) return { ...own, outcome: 'NOTHING_NEW', documentId: page };
  const { rows: [{ version }] } = await db.query<{ version: number | null }>('SELECT attach_photo_to_sheet($1,$2) AS version', [photo.id, page]);
  if (version === null) return news ? { ...own, outcome: 'ASK' } : { ...own, outcome: 'NOTHING_NEW', documentId: page };
  // The operator confirms everything since the last recorded page, not only since the previous photo.
  const baseline = revisions.find(({ recorded }) => recorded);
  const changes = !baseline ? [] : baseline === revisions[0] ? merged.issues : mergeProduction(baseline.extraction, merged.note).issues;
  return { outcome: 'ATTACHED', documentId: page, version, note: merged.note,
    issues: [...merged.follow(issues), ...changes.filter(({ severity }) => severity !== 'BLOCKER'), ...(hasNews(changes) ? [PAGE_CONTINUED] : [])] };
}
