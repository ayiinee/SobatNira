const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { bindPhotoOutput, outputIssues } = require('../dist/documents/output-evidence');
const { correctField } = require('../dist/documents/revisions');
const { readEnvelope } = require('../dist/documents/contracts');

const coordinate_space = 'ORIGINAL_IMAGE_NORMALIZED';
const photo = { revision_id: randomUUID(), submission_id: randomUUID(),
  source_asset_id: randomUUID(), source_sha256: '1'.repeat(64) };
const keys = ['grade', 'hasil_kg'];
const ref = bbox => ({ asset_id: photo.source_asset_id, coordinate_space, bbox });
const rect = (x, y, w, h) => [[x,y], [x+w,y], [x+w,y+h], [x,y+h]];
const world = (x, y) => [(x + .22 * y) / (1 + .28 * x), (.08 + .22 * x + y) / (1 + .28 * x)];

function fixture(map = (x, y) => [x, y]) {
  const note = JSON.parse(readFileSync(join(__dirname,
    '../../../docs/ai/examples/production-note-progressive-update.example.json'), 'utf8'));
  const block = note.cane_blocks[0];
  const base = block.batches[0];
  const geometry = [[.2, .36].map((y, i) => {
    const row = block.batches[i] = structuredClone(base);
    row.row_reference = 'ROW-' + (i + 1);
    const cells = { coordinate_space };
    for (const [key, x, value] of [['grade', .31, 'AP'], ['hasil_kg', .57, 25]]) {
      cells[key] = rect(x, y, .18, .16).map(([a,b]) => map(a,b));
      const [cx, cy] = map(x + .09, y + .08);
      Object.assign(row.output[key], { raw_value: String(value), normalized_value: value, status: 'READ',
        evidence: [ref([cx - .009, cy - .009, .018, .018])] });
    }
    return cells;
  })];
  return { note, geometry, first: block.batches[0], second: block.batches[1] };
}

function check(f, bound = photo, hash = photo.source_sha256) {
  bindPhotoOutput(f.note, f.geometry, bound, hash);
  return outputIssues(f.note, bound.submission_id).map(i => i.field_path);
}

test('A/D permit same-row cells in source, including rotated and projective coordinates', () => {
  for (const map of [undefined, world, (x, y) => [1-y,x]]) {
    const f = fixture(map);
    assert.deepEqual(check(f), []);
    assert.deepEqual(f.first.output_verification.photo, photo);
    assert.equal(f.first.output.hasil_kg.evidence[0].asset_id, photo.source_asset_id);
  }
});

test('B/C reject adjacent rows, boundary crossings and geometry claiming different row rules', () => {
  const wrongRow = fixture(world);
  wrongRow.first.output.hasil_kg.evidence = wrongRow.second.output.hasil_kg.evidence;
  assert.deepEqual(check(wrongRow), keys.map(key => 'cane_blocks.0.batches.0.output.' + key));
  const boundary = fixture();
  boundary.first.output.grade.evidence = [ref([.36, .35, .02, .02])];
  assert.equal(check(boundary).length, 2);
  const invented = fixture();
  invented.geometry[0][0].hasil_kg = invented.geometry[0][1].hasil_kg;
  invented.first.output.hasil_kg.evidence = invented.second.output.hasil_kg.evidence;
  assert.equal(check(invented).length, 2);
  const duplicate = fixture();
  duplicate.geometry[0][1] = duplicate.geometry[0][0];
  assert.equal(check(duplicate).length, 4);
});

test('E/H/K clarify partial geometry, missing, stale or foreign evidence, and legacy drafts', () => {
  const partial = fixture();
  partial.geometry[0][0] = null;
  assert.equal(check(partial).length, 2);
  const absent = fixture();
  absent.first.output.hasil_kg.status = 'NOT_YET_FILLED';
  absent.first.output.hasil_kg.evidence = [];
  assert.equal(check(absent).length, 2);
  const foreign = fixture();
  foreign.first.output.grade.evidence[0].asset_id = randomUUID();
  assert.equal(check(foreign).length, 2);
  const wrongPage = fixture();
  wrongPage.first.output.grade.evidence[0].page_index = 1;
  assert.equal(check(wrongPage).length, 2);
  const stale = fixture();
  assert.deepEqual(check(stale), []);
  assert.equal(outputIssues(stale.note, randomUUID()).length, 4);
  assert.equal(check(fixture(), photo, '2'.repeat(64)).length, 4);
  assert.equal(outputIssues(fixture().note, photo.submission_id).length, 4);
  const f = fixture();
  const ids = { request_id: randomUUID(), document_id: randomUUID(), revision_id: photo.revision_id,
    submission_id: photo.submission_id, source_asset_id: photo.source_asset_id };
  const envelope = { ...ids, schema_version: '1.0.0', document_type: 'PRODUCTION_NOTE', status: 'COMPLETED',
    extraction: f.note, issues: [], processing: { ocr_engine: 'SYNTHETIC', started_at: '2026-11-27T00:00:00Z', duration_ms: 0 } };
  assert.throws(() => readEnvelope({ ...envelope, revision_id: randomUUID() }, ids, photo.source_sha256), /INVALID_OCR_CONTRACT/);
  bindPhotoOutput(f.note, f.geometry, photo, photo.source_sha256);
  assert.throws(() => readEnvelope(envelope, ids, photo.source_sha256), /INVALID_OCR_CONTRACT/);
});

test('F/L retain candidate grades and require explicit human confirmation of both fields', () => {
  const f = fixture();
  const grade = f.first.output.grade;
  grade.alternatives = ['AP', 'BP'].map(value => ({ value, source: 'PADDLE_OCR', confidence: .6 }));
  assert.equal(check(f).length, 2);
  grade.status = 'AMBIGUOUS';
  grade.normalized_value = null;
  assert.equal(check(f).length, 2);
  const root = 'cane_blocks.0.batches.0.output.';
  const afterGrade = correctField(f.note, root + 'grade', 'AP', 'OPERATOR_CORRECTION', photo.submission_id);
  assert.deepEqual(outputIssues(afterGrade, photo.submission_id).map(i => i.field_path), [root + 'hasil_kg']);
  const corrected = correctField(afterGrade, root + 'hasil_kg', 25, 'OPERATOR_CORRECTION', photo.submission_id);
  assert.deepEqual(outputIssues(corrected, photo.submission_id), []);
  assert.deepEqual(corrected.cane_blocks[0].batches[0].output.grade.alternatives, grade.alternatives);
  assert.deepEqual(corrected.cane_blocks[0].batches[0].output.grade.evidence, grade.evidence);
});

test('one KIRIM verifies clear GRADE and HASIL while a competing reading stays a question', () => {
  const { operatorChecks } = require('../dist/documents/operator-readiness');
  const { confirmReadOutput, withOutputIssues } = require('../dist/documents/output-evidence');
  const f = fixture();
  const submission = photo.submission_id;
  f.second.output.grade.alternatives = [{ value: 'BP', source: 'GEMINI_REREAD', confidence: null }];
  const root = 'cane_blocks.0.batches.';
  const outputQuestions = () => [...operatorChecks(f.note, withOutputIssues(f.note, [], submission)).questions.keys()]
    .filter(path => path.includes('.output.'));
  // Without photo geometry every cell needs a human, but only the disputed one is asked one by one.
  assert.deepEqual(outputQuestions(), [root + '1.output.grade']);
  assert.deepEqual(confirmReadOutput(f.note, submission),
    [root + '0.output.grade', root + '0.output.hasil_kg', root + '1.output.hasil_kg']);
  assert.deepEqual(outputIssues(f.note, submission).map(i => i.field_path), [root + '1.output.grade']);
  // A KIRIM on another photo of the same note does not carry over.
  assert.equal(outputIssues(f.note, randomUUID()).length, 4);
});
