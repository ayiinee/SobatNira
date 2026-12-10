import { Evidence, Field, Issue, Note } from './contracts';
import { PRODUCTION_CODE } from '../production/production.dto';

const keys = ['grade', 'hasil_kg'] as const;
type OutputKey = typeof keys[number];
type Point = [number, number];
type Quad = [Point, Point, Point, Point];
type Photo = { revision_id: string; submission_id: string; source_asset_id: string; source_sha256: string };
type Verification = { photo?: Photo; human?: { submission_id: string; fields: OutputKey[] } };
type Row = { output: Record<OutputKey, Field>; output_verification?: Verification };
type Cells = Record<OutputKey, Quad>;
const empty = ['BLANK', 'NOT_YET_FILLED', 'NOT_PRESENT'];
const epsilon = 1e-9;

function rows(note: Note) {
  if (note.document_type !== 'PRODUCTION_NOTE') return [];
  return (note.cane_blocks as { batches: Row[] }[]).flatMap((block, b) =>
    block.batches.map((row, r) => ({ row, block: b, index: r, path: `cane_blocks.${b}.batches.${r}` })));
}

function cross(a: Point, b: Point, c: Point) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function quad(value: unknown): Quad | undefined {
  if (!Array.isArray(value) || value.length !== 4 || value.some(p => !Array.isArray(p) || p.length !== 2 ||
    p.some(x => !Number.isFinite(x) || x <= 0 || x >= 1))) return;
  const points = value as Quad;
  const turns = points.map((p, i) => cross(p, points[(i + 1) % 4], points[(i + 2) % 4]));
  if (turns.every(t => t > epsilon) || turns.every(t => t < -epsilon)) return points;
}

function inside(cell: Quad, box: Evidence) {
  const [x, y, w, h] = box.bbox;
  const corners: Point[] = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  const direction = Math.sign(cross(cell[0], cell[1], cell[2]));
  // Require the entire original box inside all four edges. A clipped or
  // touching box does not establish on which side of the rule its ink lies.
  return corners.every(p => cell.every((a, i) => direction * cross(a, cell[(i + 1) % 4], p) > epsilon));
}

function cells(value: unknown): Cells | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const geometry = value as Record<string, unknown>;
  if (geometry.coordinate_space !== 'ORIGINAL_IMAGE_NORMALIZED') return;
  const grade = quad(geometry.grade);
  const hasil_kg = quad(geometry.hasil_kg);
  if (!grade || !hasil_kg) return;
  // Require the same projected top and bottom production rules. The
  // coordinates are ordered top-left, top-right, bottom-right, bottom-left
  // in the table frame, even when the original raster is tilted.
  for (const [left, right] of [[0, 1], [3, 2]]) {
    const a = grade[left], b = grade[right];
    const c = hasil_kg[left], d = hasil_kg[right];
    if ([c, d].some(p => Math.abs(cross(a, b, p)) > 1e-7)) return;
    const project = (p: Point) => (p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1]);
    if (project(c) >= project(d) || (project(d) > epsilon && project(c) < project(b) - epsilon)) return;
  }
  return { grade, hasil_kg };
}

function hasValue(field: Field, key: OutputKey) {
  if (field.status !== 'READ') return false;
  const value = field.normalized_value;
  if (key === 'grade') return typeof value === 'string' && value.trim().length <= 40 && PRODUCTION_CODE.test(value.trim());
  return field.unit === 'kg' && typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export function bindPhotoOutput(note: Note, geometry: unknown, photo: Photo, reportedHash: unknown) {
  const entries = rows(note).map(entry => {
    const block = Array.isArray(geometry) ? geometry[entry.block] : null;
    return { ...entry, cells: Array.isArray(block) ? cells(block[entry.index]) : undefined };
  });
  const proposed = entries.filter(entry => entry.cells !== undefined);
  for (const entry of entries) {
    delete entry.row.output_verification;
    if (reportedHash !== photo.source_sha256 || !entry.cells) continue;
    if (keys.every(key => {
      const field = entry.row.output[key];
      const selected = field.evidence;
      const competingGrade = key === 'grade' && field.alternatives?.some(candidate =>
        typeof candidate.value === 'string' &&
        candidate.value.trim().toUpperCase() !== String(field.normalized_value).trim().toUpperCase());
      return hasValue(field, key) && !competingGrade && selected.length > 0 && selected.every(ref =>
        ref.asset_id === photo.source_asset_id && ref.coordinate_space === 'ORIGINAL_IMAGE_NORMALIZED' &&
        (ref.page_index == null || ref.page_index === 0) &&
        inside(entry.cells![key], ref) &&
        proposed.every(other => keys.every(otherKey => (other === entry && otherKey === key) ||
          !inside(other.cells![otherKey], ref))));
    })) entry.row.output_verification = { photo };
  }
}

export function outputIssues(note: Note, submissionId: string | undefined): Issue[] {
  return rows(note).flatMap(({ row, path }) => {
    const verification = row.output_verification;
    const photo = verification?.photo;
    const human = verification?.human;
    // A cooking-only progressive row can still be reviewed for milling.
    const blank = keys.every(key => {
      const field = row.output[key];
      return field.normalized_value === null && !field.alternatives?.length &&
        empty.includes(field.status);
    });
    if (blank) return [];
    // An empty grade beside a result means "not graded yet".
    if (submissionId && photo?.submission_id === submissionId && !human && keys.every(key => hasValue(row.output[key], key))) return [];
    const ungraded = row.output.grade.normalized_value === null && !row.output.grade.alternatives?.length &&
      empty.includes(row.output.grade.status);
    return keys.filter(key => !(key === 'grade' && ungraded) && !(submissionId && human?.submission_id === submissionId &&
      human.fields.includes(key) && hasValue(row.output[key], key))).map(key => ({
        code: 'OUTPUT_ROW_VERIFICATION_REQUIRED', severity: 'ERROR',
        field_path: `${path}.output.${key}`,
        message: 'Periksa GRADE dan HASIL (kg) pada baris wajan yang sama di foto ini.',
      }));
  });
}

export function withOutputIssues(note: Note, issues: Issue[], submissionId: string) {
  return [...issues.filter(issue => issue.code !== 'OUTPUT_ROW_VERIFICATION_REQUIRED'), ...outputIssues(note, submissionId)];
}

// A read GRADE/HASIL without a competing reading can be verified by the operator's single KIRIM on the whole note.
export function confirmableOutput(field: Field, key: string) {
  return (key === 'grade' || key === 'hasil_kg') && hasValue(field, key as OutputKey) && !field.alternatives?.some(candidate =>
    String(candidate.value ?? '').trim().toUpperCase() !== String(field.normalized_value).trim().toUpperCase());
}

// Records the operator's KIRIM as human verification of every confirmable output cell; returns the confirmed paths.
export function confirmReadOutput(note: Note, submissionId: string) {
  const confirmed: string[] = [];
  for (const { row, path } of rows(note)) {
    const selected = keys.filter(key => confirmableOutput(row.output[key], key));
    if (!selected.length) continue;
    const existing = row.output_verification?.human;
    const prior = existing?.submission_id === submissionId ? existing.fields : [];
    row.output_verification = { ...row.output_verification,
      human: { submission_id: submissionId, fields: [...new Set([...prior, ...selected])] } };
    confirmed.push(...selected.map(key => `${path}.output.${key}`));
  }
  return confirmed;
}

export function confirmHumanOutput(note: Note, path: string, submissionId: string) {
  for (const { row, path: root } of rows(note)) {
    const selected = keys.filter(key => path === `${root}.output.${key}` ||
      (path === '' && row.output[key].source === 'ADMIN_CORRECTION' && hasValue(row.output[key], key)));
    if (!selected.length) continue;
    const existing = row.output_verification?.human;
    const confirmed = existing?.submission_id === submissionId ? existing.fields : [];
    row.output_verification = { ...row.output_verification,
      human: { submission_id: submissionId, fields: [...new Set([...confirmed, ...selected])] } };
  }
}
