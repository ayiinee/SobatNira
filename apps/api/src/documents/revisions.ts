import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Field, fields, Issue, Note, UUID, validNote } from './contracts';
import { confirmHumanOutput } from './output-evidence';

type Row = { row_reference: string; slot?: number; draft_batch_id?: string | null; pan_number: Field; brix: Field;
  cooking: { jam_turun: Field; isi_kg: Field; gamping: Field }; [key: string]: unknown };
type Block = { block_reference: string; sticker?: unknown; cane_label: Field; batches: Row[]; [key: string]: unknown };
const missing = new Set(['BLANK', 'NOT_YET_FILLED', 'NOT_PRESENT', 'ILLEGIBLE']);
const read = (field: Field) => field.status === 'READ' ? field.normalized_value : null;
const pan = (row: Row) => read(row.pan_number);
const finish = (row: Row) => read(row.cooking.jam_turun);
const anchor = (row: Row) => pan(row) !== null && finish(row) !== null
  ? JSON.stringify([String(pan(row)), finish(row)]) : undefined;
const blockLabel = (block: Block) => read(block.cane_label);
const validId = (row: Row) => typeof row.draft_batch_id === 'string' && UUID.test(row.draft_batch_id)
  ? row.draft_batch_id : undefined;

function positionalReference(reference: string, prefix: string, position: number) {
  const canonical = prefix + position;
  // Accept the two spellings emitted by the existing parsers/examples, and
  // only for the current position. An envelope cannot supply custom IDs.
  return reference === prefix + String(position).padStart(3, '0') ? reference : canonical;
}

export function resetProductionReferences(note: Note) {
  for (const [index, block] of (note.cane_blocks as Block[]).entries()) {
    block.block_reference = positionalReference(block.block_reference, 'BLOCK-', index + 1);
    for (const [position, row] of block.batches.entries()) {
      row.row_reference = positionalReference(row.row_reference, 'ROW-', position + 1);
      delete row.draft_batch_id;
    }
  }
}

export function initializeProductionBatchIds(note: Note) {
  resetProductionReferences(note);
  for (const block of note.cane_blocks as Block[]) {
    for (const row of block.batches) row.draft_batch_id = randomUUID();
  }
}

function allocateReference(prefix: string, reserved: Set<string>) {
  let next = 1;
  while (reserved.has(prefix + next) || reserved.has(prefix + String(next).padStart(3, '0'))) next++;
  const reference = prefix + next;
  reserved.add(reference);
  return reference;
}

/**
 * A kloter with more than five rows continues in the next printed section under the same code: its rows become one block.
 * Returns the issues with their paths following the moved fields.
 */
export function joinSections(note: Note, issues: Issue[]) {
  const blocks = (note.cane_blocks ?? []) as Block[];
  const before = fields(note);
  const first = new Map<unknown, Block>();
  const kept = blocks.filter(block => {
    const label = blockLabel(block);
    const start = block.sticker && label !== null ? first.get(label) : undefined;
    if (!start) {
      if (block.sticker && label !== null) first.set(label, block);
      return true;
    }
    const sections = Math.ceil(Math.max(0, ...start.batches.map(row => row.slot ?? 0)) / 5);
    const references = new Set(start.batches.map(row => row.row_reference));
    for (const row of block.batches) {
      if (row.slot) row.slot += 5 * sections;
      row.row_reference = allocateReference('ROW-', references);
      start.batches.push(row);
    }
    return false;
  });
  if (kept.length === blocks.length) return issues;
  note.cane_blocks = kept;
  const after = new Map(fields(note).map(([path, field]) => [field, path]));
  const moves = new Map(before.map(([path, field]) => [path, after.get(field)]));
  const follow = (list: Issue[]) => list.flatMap(issue => !issue.field_path || !moves.has(issue.field_path) ? [issue]
    : moves.get(issue.field_path) ? [{ ...issue, field_path: moves.get(issue.field_path) }] : []);
  note.issues = follow(note.issues);
  return follow(issues);
}

function validReferences(values: string[]) {
  return values.every(value => typeof value === 'string' && value.trim().length > 0) &&
    new Set(values).size === values.length;
}

function mergeFields(previous: Record<string, unknown>, incoming: Record<string, unknown>, prefix: string, issues: Issue[]) {
  const oldFields = new Map(fields(previous));
  for (const [path, field] of fields(incoming)) {
    const old = oldFields.get(path);
    if (!old || old.status !== 'READ') {
      if (field.status === 'READ') issues.push({ code: 'REVISION_FIELD_ADDED', severity: 'INFO',
        field_path: prefix + '.' + path, message: 'Nilai baru pada foto lanjutan.' });
      continue;
    }
    if (missing.has(field.status)) Object.assign(field, old);
    else if (field.status === 'READ' && field.normalized_value !== old.normalized_value) {
      issues.push({ code: 'REVISION_FIELD_CHANGED', severity: 'WARNING', field_path: prefix + '.' + path,
        message: 'Nilai berbeda dari revisi sebelumnya.' });
    }
  }
}

function rowBox(row: Row) {
  return row.pan_number.evidence.find((item) => item.coordinate_space === 'ORIGINAL_IMAGE_NORMALIZED'
    && item.bbox.length === 4 && item.bbox.every(Number.isFinite) && item.bbox[2] > 0 && item.bbox[3] > 0)?.bbox;
}

function sameLocation(old: Row, incoming: Row) {
  const a = rowBox(old), b = rowBox(incoming);
  return !!a && !!b && Math.abs(a[0] + a[2] / 2 - b[0] - b[2] / 2) <= .05 &&
    Math.abs(a[1] + a[3] / 2 - b[1] - b[3] / 2) <= .025 &&
    Math.max(a[3], b[3]) <= 1.4 * Math.min(a[3], b[3]);
}

function consistentCooking(old: Row, incoming: Row) {
  const pairs = [[old.brix, incoming.brix], [old.cooking.isi_kg, incoming.cooking.isi_kg],
    [old.cooking.gamping, incoming.cooking.gamping]]
    .map(([a,b]) => [read(a), read(b)]).filter(([a,b]) => a !== null && b !== null);
  return pairs.length >= 2 && pairs.every(([a,b]) => a === b);
}

function duplicateAnchors(block: Block) {
  const anchors = block.batches.map(anchor).filter(value => value !== undefined);
  return new Set(anchors).size !== anchors.length;
}

type RowMerge = { old?: Row; incoming: Row };

function rowPlan(previous: Row[], incoming: Row[]) {
  const matches = new Map<Row, Row>();
  const incomingAnchors = new Map(incoming.filter(row => anchor(row) !== undefined).map(row => [anchor(row), row]));
  const remaining = new Set(incoming);
  for (const old of previous) {
    const match = incomingAnchors.get(anchor(old));
    if (match) {
      matches.set(old, match);
      remaining.delete(match);
    }
  }

  const unmatched = previous.filter(row => !matches.has(row));
  const links = unmatched.map(old => {
    const nearby = [...remaining].filter(row => sameLocation(old, row));
    const candidates = nearby.length ? nearby : [...remaining].filter(row => pan(old) === pan(row)
      && (finish(old) === null || finish(row) === null || !rowBox(old) || !rowBox(row)));
    return { old, candidates };
  });
  for (const { old, candidates } of links) {
    if (!candidates.length) continue;
    const [match] = candidates;
    // Crops/reframing are accepted by the exact anchor. Without time, require
    // independent cooking fields, geometry, and a unique one-to-one candidate.
    if (candidates.length !== 1 || links.some(link => link.old !== old && link.candidates.includes(match)) ||
        pan(old) !== pan(match) || (finish(old) !== null && finish(match) !== null) ||
        !sameLocation(old, match) || !consistentCooking(old, match)) return undefined;
    matches.set(old, match);
    remaining.delete(match);
  }

  let last = -1;
  const result: RowMerge[] = [];
  for (const old of previous) {
    const match = matches.get(old);
    if (!match) {
      const carried = structuredClone(old);
      delete carried.output_verification;
      result.push({ incoming: carried });
      continue;
    }
    const index = incoming.indexOf(match);
    if (index <= last) return undefined;
    for (const added of incoming.slice(last + 1, index)) result.push({ incoming: added });
    result.push({ old, incoming: match });
    last = index;
  }
  for (const added of incoming.slice(last + 1)) result.push({ incoming: added });
  return result;
}

function sameAnchor(old: Row, incoming: Row) {
  const key = anchor(old);
  return key !== undefined && key === anchor(incoming);
}

function sharesRows(old: Block, incoming: Block) {
  return old.batches.some(a => incoming.batches.some(b => sameAnchor(a, b) || sameLocation(a, b) ||
    (pan(a) === pan(b) && (finish(a) === null || finish(b) === null) && (!rowBox(a) || !rowBox(b)))));
}

function provesMarkerCorrection(old: Block, plan: RowMerge[]) {
  const matched = plan.filter(item => item.old !== undefined);
  if (matched.length !== old.batches.length) return false;
  // Treat an additional row at a historical row's location as unresolved.
  if (plan.some(item => !item.old && old.batches.some(row => sameLocation(row, item.incoming)))) return false;
  const anchored = matched.filter(({ old, incoming }) => old && sameAnchor(old, incoming));
  // Two ordered anchors can survive reframing. A single anchor needs independent geometry.
  return anchored.length >= 2 || anchored.some(({ old, incoming }) => old && sameLocation(old, incoming));
}

export function mergeProduction(previous: Note, incoming: Note, bookedLabels = new Set<string>()) {
  const next = structuredClone(incoming);
  const prior = previous.cane_blocks as Block[];
  const latest = next.cane_blocks as Block[];
  const issues: Issue[] = [];
  // The AI envelope is never authoritative for identities, including on a blocked merge.
  resetProductionReferences(next);
  const blocked = () => ({ note: next, issues: [{ code: 'ROW_MATCH_REQUIRED', severity: 'BLOCKER',
    message: 'Perlu verifikasi blok atau baris pada kedua revisi.' }] as Issue[] });
  const priorIds = prior.flatMap(block => block.batches.map(validId).filter(Boolean));
  if (new Set(priorIds).size !== priorIds.length ||
    !validReferences(prior.map(block => block.block_reference)) ||
    prior.some(block => !validReferences(block.batches.map(row => row.row_reference))) ||
    [prior, latest].some(blocks =>
    blocks.some(block => !blockLabel(block) || duplicateAnchors(block) || block.batches.some(row => pan(row) === null)) ||
    new Set(blocks.map(blockLabel)).size !== blocks.length)) return blocked();

  const absent = new Set(prior.filter(block => !latest.some(item => blockLabel(item) === blockLabel(block))));
  const addedBlocks = new Set<Block>();
  const plans = new Map<Block, { previous: Block; rows: RowMerge[]; markerChanged: boolean }>();
  for (const block of latest) {
    let old = prior.find(item => blockLabel(item) === blockLabel(block));
    const markerChanged = !old;
    if (!old) {
      const candidates = prior.filter(item => sharesRows(item, block));
      if (!candidates.length) {
        addedBlocks.add(block);
        continue;
      }
      const [candidate] = candidates;
      if (candidates.length !== 1 || !absent.has(candidate) ||
          latest.some(item => item !== block && sharesRows(candidate, item))) return blocked();
      old = candidate;
    }
    const rows = rowPlan(old.batches, block.batches);
    if (!rows || (markerChanged && (bookedLabels.has(String(blockLabel(old))) ||
        !provesMarkerCorrection(old, rows)))) return blocked();
    plans.set(block, { previous: old, rows, markerChanged });
    absent.delete(old);
  }

  mergeFields(previous.header as Record<string, unknown>, next.header as Record<string, unknown>, 'header', issues);
  for (const old of absent) {
    const carried = structuredClone(old);
    for (const row of carried.batches) delete row.output_verification;
    latest.push(carried);
  }

  const reservedBlocks = new Set(prior.map(block => block.block_reference));
  for (const [index, block] of latest.entries()) {
    const plan = plans.get(block);
    if (plan) {
      block.block_reference = plan.previous.block_reference;
      const reservedRows = new Set(plan.previous.batches.map(row => row.row_reference));
      if (plan.markerChanged) issues.push({ code: 'REVISION_FIELD_CHANGED', severity: 'WARNING',
        field_path: 'cane_blocks.' + index + '.cane_label', message: 'Label tebu berbeda dari revisi sebelumnya.' });
      const added = new Set(block.batches);
      block.batches = plan.rows.map(({ incoming }) => incoming);
      for (const [rowIndex, item] of plan.rows.entries()) {
        const root = 'cane_blocks.' + index + '.batches.' + rowIndex;
        if (item.old) {
          mergeFields(item.old, item.incoming, root, issues);
          item.incoming.row_reference = item.old.row_reference;
          item.incoming.draft_batch_id = validId(item.old);
        } else if (added.has(item.incoming)) {
          item.incoming.row_reference = allocateReference('ROW-', reservedRows);
          issues.push({ code: 'REVISION_FIELD_ADDED', severity: 'INFO',
            field_path: root + '.pan_number', message: 'Baris masak baru.' });
        }
      }
    } else if (addedBlocks.has(block)) {
      block.block_reference = allocateReference('BLOCK-', reservedBlocks);
      issues.push({ code: 'REVISION_FIELD_ADDED', severity: 'INFO',
        field_path: 'cane_blocks.' + index + '.cane_label', message: 'Blok tebu baru.' });
    }
    for (const row of block.batches) row.draft_batch_id = validId(row) ?? randomUUID();
  }
  const columns = next.unmapped_columns as Array<{ header_raw: string | null }>;
  for (const column of previous.unmapped_columns as typeof columns) {
    if (!columns.some(({ header_raw }) => header_raw === column.header_raw)) columns.push(structuredClone(column));
  }
  return { note: next, issues };
}

export function setCorrectedValue(field: Field | undefined, path: string, value: unknown, source: 'OPERATOR_CORRECTION' | 'ADMIN_CORRECTION') {
  const name = path.split('.').at(-1);
  let valid = typeof value === 'string' && value.trim().length > 0 && value.length <= 300;
  if (field?.unit === 'kg' || name === 'brix') valid = typeof value === 'number' && Number.isFinite(value) && value >= 0;
  if (name === 'arrival_date' || name === 'production_date') {
    valid = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  }
  if (name === 'jam_turun' || name === 'arrival_time') valid = typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  if (!field || !valid) throw new BadRequestException('Field atau nilai koreksi tidak valid');
  field.normalized_value = value as string | number;
  field.status = 'READ';
  field.source = source;
  field.confidence = null;
}

export function correctField(note: Note, path: string, value: unknown, source: 'OPERATOR_CORRECTION' | 'ADMIN_CORRECTION',
  submissionId?: string) {
  const edited = structuredClone(note);
  const field = fields(edited).find(([key]) => key === path)?.[1];
  setCorrectedValue(field, path, value, source);
  if (submissionId) confirmHumanOutput(edited, path, submissionId);
  if (edited.document_type === 'PRODUCTION_NOTE') {
    const match = /^cane_blocks[.](\d+)[.]cane_label$/.exec(path);
    if (match) {
      const block = (edited.cane_blocks as Block[])[Number(match[1])];
      block.kloter_match = { status: 'NOT_ATTEMPTED', candidate_kloter_id: null, match_method: 'NONE' };
    }
  }
  edited.issues = edited.issues.filter((issue) => issue.field_path !== path);
  if (!validNote(edited, note.document_type)) throw new BadRequestException('Koreksi melanggar kontrak nota');
  return edited;
}
