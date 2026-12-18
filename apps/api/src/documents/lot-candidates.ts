import { DatabaseSession } from '../database/database.service';
import { Field, Issue, Note } from './contracts';

type Block = { sticker?: unknown; cane_label: Field; kloter_match: {
  status: 'NOT_ATTEMPTED' | 'UNMATCHED' | 'AMBIGUOUS' | 'CANDIDATE';
  candidate_kloter_id: string | null;
  match_method: 'NONE' | 'ATTRIBUTE_MATCH';
  match_evidence?: string[];
} };
type Candidate = { block_index: number; lot_id: string; revision_id: string };

export async function attachIntakeCandidates(db: DatabaseSession, factoryId: string, note: Note): Promise<Issue[]> {
  const blocks = note.cane_blocks as Block[];
  const probes = [];
  for (const [index, block] of blocks.entries()) {
    if (block.sticker) continue;
    const label = block.cane_label;
    block.kloter_match = { status: label.status === 'READ' ? 'NOT_ATTEMPTED' : 'AMBIGUOUS',
      candidate_kloter_id: null, match_method: 'NONE' };
    if (label.status === 'READ' && label.raw_value && /[0-9]/.test(label.raw_value)) {
      // Layout-first can provide a pair verified against two physical label lines.
      // Free-form legacy labels keep the existing review-only candidate behavior.
      const pair = typeof label.normalized_value === 'string' && /\bPENGIRIM\b/i.test(label.raw_value) &&
        /\b(?:KENDARAAN|POLISI|NOPOL|PLAT)\b/i.test(label.raw_value)
        ? /^([^/]+) \/ ([^/]+)$/.exec(label.normalized_value) : null;
      probes.push({ block_index: index, raw: label.raw_value, sender: pair?.[1] ?? null, vehicle: pair?.[2] ?? null });
    }
  }
  if (!probes.length) return [];

  // An approved intake points to the exact signed extraction. Use both exact
  // identities and keep at most two candidates to detect non-unique matches.
  const { rows } = await db.query<Candidate>(`WITH receipts AS (
    SELECT i.lot_id, i.ocr_revision_id AS revision_id,
      trim(regexp_replace(upper(r.extraction #>> '{header,supplier_name,normalized_value}'), '[^[:alnum:]]+', ' ', 'g')) AS sender,
      trim(regexp_replace(upper(r.extraction #>> '{header,vehicle_number,normalized_value}'), '[^[:alnum:]]+', ' ', 'g')) AS vehicle
    FROM sobatnira.factories f
    JOIN sobatnira.intake_records i ON i.factory_id=f.id AND i.tenant_id=f.tenant_id AND NOT i.is_synthetic
    JOIN source_documents d ON d.id=i.ocr_document_id AND d.factory_id=f.id AND d.document_type='TRUCK_ARRIVAL_NOTE'
    JOIN document_revisions r ON r.id=i.ocr_revision_id AND r.document_id=d.id
    JOIN document_approvals a ON a.document_id=d.id AND a.revision_id=r.id
    WHERE f.id=$1 AND r.extraction #>> '{header,supplier_name,status}'='READ'
      AND r.extraction #>> '{header,vehicle_number,status}'='READ'
  )
  SELECT p.block_index, c.lot_id, c.revision_id
  FROM jsonb_to_recordset($2::jsonb) AS p(block_index int, raw text, sender text, vehicle text)
  CROSS JOIN LATERAL (
    SELECT DISTINCT r.lot_id, r.revision_id FROM receipts r
    WHERE length(r.sender)>1 AND length(r.vehicle)>2 AND r.vehicle ~ '[0-9]'
      AND (p.sender IS NULL OR r.sender=trim(regexp_replace(upper(p.sender), '[^[:alnum:]]+', ' ', 'g')))
      AND (p.vehicle IS NULL OR r.vehicle=trim(regexp_replace(upper(p.vehicle), '[^[:alnum:]]+', ' ', 'g')))
      AND strpos(' ' || trim(regexp_replace(upper(p.raw), '[^[:alnum:]]+', ' ', 'g')) || ' ', ' ' || r.sender || ' ')>0
      AND strpos(' ' || trim(regexp_replace(upper(p.raw), '[^[:alnum:]]+', ' ', 'g')) || ' ', ' ' || r.vehicle || ' ')>0
    ORDER BY r.lot_id LIMIT 2
  ) c`, [factoryId, JSON.stringify(probes)]);

  const issues: Issue[] = [];
  for (const { block_index } of probes) {
    const candidates = rows.filter(row => row.block_index === block_index);
    const block = blocks[block_index];
    if (candidates.length === 1) {
      const result = candidates[0];
      block.kloter_match = { status: 'CANDIDATE', candidate_kloter_id: result.lot_id, match_method: 'ATTRIBUTE_MATCH',
        match_evidence: ['supplier_name', 'vehicle_number', 'intake_revision:' + result.revision_id] };
    } else if (candidates.length > 1) {
      block.kloter_match.status = 'AMBIGUOUS';
      issues.push({ code: 'KLOTER_MATCH_AMBIGUOUS', severity: 'WARNING', field_path: 'cane_blocks.' + block_index + '.cane_label',
        message: 'Lebih dari satu nota penerimaan cocok. Pilih kloter saat peninjauan.' });
    } else block.kloter_match.status = 'UNMATCHED';
  }
  return issues;
}

