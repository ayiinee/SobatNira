import { fields, Issue, Note, optionalField } from './contracts';
import { jakartaDay } from './kloter-links';
import { confirmableOutput, withOutputIssues } from './output-evidence';

const ASKED_AS = new Set(['OCR_VISION_DISAGREE', 'OUTPUT_ROW_VERIFICATION_REQUIRED', 'STICKER_DOUBTFUL', 'RECEIPT_NOT_CONFIRMED',
  'STICKER_RECEIPT_NOT_FOUND']);

export function blocksApproval({ severity, field_path }: Issue) {
  return (severity === 'ERROR' || severity === 'BLOCKER') && !(field_path && optionalField(field_path));
}

export function operatorChecks(note: Note, issues: Issue[], submissionId?: string) {
  if (submissionId) issues = withOutputIssues(note, issues, submissionId);
  const values = new Map(fields(note));
  const questions = new Map<string, string>();
  const requireField = (path: string, valid: boolean, code = 'REQUIRED_FIELD') => {
    if (!valid) questions.set(path, code);
  };
  const read = (path: string) => {
    const field = values.get(path);
    return field?.status === 'READ' ? field.normalized_value : null;
  };
  const hasText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

  if (note.document_type === 'TRUCK_ARRIVAL_NOTE') {
    for (const key of ['arrival_date', 'supplier_name', 'cane_type']) {
      requireField(`header.${key}`, hasText(read(`header.${key}`)));
    }
    const arrived = read('header.arrival_date');
    if (hasText(arrived)) requireField('header.arrival_date', arrived <= jakartaDay(new Date()), 'FUTURE_DATE');
    const weight = read('header.net_weight_kg');
    requireField('header.net_weight_kg', typeof weight === 'number' && Number.isFinite(weight) && weight > 0);
  }

  if (note.document_type === 'PRODUCTION_NOTE') {
    // The production date links the note to the truck arrival of its kloter.
    requireField('header.production_date', hasText(read('header.production_date')));
  }

  const blocks = Array.isArray(note.cane_blocks) ? note.cane_blocks : [];
  const labels = new Set<string>();
  let documentBlocked = note.document_type === 'PRODUCTION_NOTE' && blocks.length === 0;
  for (const [index, block] of blocks.entries()) {
    const path = `cane_blocks.${index}.cane_label`;
    const label = read(path);
    if (!hasText(label)) requireField(path, false);
    // Sections of the printed form with one code are joined, they are not a repeated label.
    else if (labels.has(label.trim()) && !block.sticker) requireField(path, false, 'DUPLICATE_CANE_LABEL');
    else labels.add(label.trim());
    for (const row of block.batches.keys()) {
      const root = `cane_blocks.${index}.batches.${row}`;
      if (read(`${root}.output.hasil_kg`) === null) continue;
      for (const key of ['pan_number', 'cooking.jam_turun']) requireField(`${root}.${key}`, read(`${root}.${key}`) !== null);
    }
  }

  const fieldIssues = new Map(issues.filter(issue => issue.field_path).map(issue => [issue.field_path, issue]));
  for (const [path, field] of values) {
    if ((field.status === 'AMBIGUOUS' || field.status === 'ILLEGIBLE') && !optionalField(path)) {
      const reason = fieldIssues.get(path)?.code;
      questions.set(path, reason && ASKED_AS.has(reason) ? reason : `${field.status}_FIELD`);
    }
  }
  const disputed = new Set(issues.filter(issue => issue.code === 'OCR_VISION_DISAGREE').map(issue => issue.field_path));
  for (const issue of issues) {
    if (!blocksApproval(issue)) continue;
    const field = issue.field_path ? values.get(issue.field_path) : undefined;
    // Clear GRADE/HASIL readings are verified once by KIRIM on the full summary instead of cell by cell.
    if (issue.code === 'OUTPUT_ROW_VERIFICATION_REQUIRED' && field && !disputed.has(issue.field_path) &&
        confirmableOutput(field, issue.field_path!.split('.').at(-1)!)) continue;
    if (issue.field_path && values.has(issue.field_path)) {
      if (!questions.has(issue.field_path)) questions.set(issue.field_path, issue.code);
    } else documentBlocked = true;
  }
  return { questions, documentBlocked };
}
