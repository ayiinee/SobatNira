const test = require('node:test');
const assert = require('node:assert/strict');
const { hasNews, initializeProductionBatchIds, mergeProduction } = require('../dist/documents/revisions');
const { correctField } = require('../dist/documents/revisions');
const { validNote } = require('../dist/documents/contracts');
const { cell, pageNote } = require('./integration/document-fixture.cjs');

const kloter = (code, rows, over = {}) => ({ code, rows, sticker: ['2026-09-26', code ?? 'Sumber Jaya', over.weight ?? 9500], ...over });
const makmur = kloter('MKM-260926-1A', [[1, '19:40', 82], [2, '20:15', 80]]);
const rejo = kloter('REJ-260926-1A', [[3, '21:10', 81]], { weight: 8640 });
const unread = kloter(null, [[4, '22:05', 79]], { weight: 7300 });
function page(sections) {
  const note = pageNote(sections, '2026-09-27');
  note.cane_blocks.forEach((block, index) => {
    const { code } = sections[index];
    if (code) Object.assign(block.cane_label, { status: 'READ', normalized_value: code, source: 'SYSTEM_DERIVED' });
    else Object.assign(block.cane_label, { status: 'ILLEGIBLE' });
  });
  return note;
}
const recorded = sections => {
  const note = page(sections);
  initializeProductionBatchIds(note);
  return note;
};
const labels = note => note.cane_blocks.map(block => block.cane_label.normalized_value);
const blocked = issues => issues.some(issue => issue.severity === 'BLOCKER');
const codes = issues => issues.map(({ code, field_path }) => `${code} ${field_path}`);

test('a later photo of the page adds only what is new', () => {
  const before = recorded([makmur]);
  const { note, issues } = mergeProduction(before, page([makmur, rejo, unread]));
  assert.deepEqual(labels(note), ['MKM-260926-1A', 'REJ-260926-1A', null]);
  assert.equal(blocked(issues), false);
  assert.deepEqual(codes(issues), ['REVISION_FIELD_ADDED cane_blocks.1.cane_label', 'REVISION_FIELD_ADDED cane_blocks.2.cane_label']);
  assert.deepEqual(note.cane_blocks[0].batches.map(row => row.draft_batch_id), before.cane_blocks[0].batches.map(row => row.draft_batch_id));
  assert.equal(validNote(note, 'PRODUCTION_NOTE'), true);
  assert.equal(hasNews(mergeProduction(recorded([makmur]), page([makmur])).issues), false);
});

test('a result written later fills the same printed row', () => {
  const cooking = kloter('MKM-260926-1A', [[1, '19:40', 82], [2, null, null, null]]);
  const before = recorded([cooking]);
  const { note, issues } = mergeProduction(before, page([kloter('MKM-260926-1A', [[1, '19:40', 82], [2, '20:15', 80], [5, '21:35', 77]])]));
  assert.equal(note.cane_blocks[0].batches[1].output.hasil_kg.normalized_value, 80);
  assert.equal(note.cane_blocks[0].batches[1].draft_batch_id, before.cane_blocks[0].batches[1].draft_batch_id);
  assert.equal(hasNews(issues), true);
  assert.equal(codes(issues).includes('REVISION_FIELD_ADDED cane_blocks.0.batches.2.pan_number'), true);
});

test('an unclear or empty reading never erases a recorded value', () => {
  const before = recorded([makmur]);
  const again = page([makmur]);
  const [first, second] = again.cane_blocks[0].batches;
  first.output.hasil_kg = cell('hasil_kg', null);
  second.output.hasil_kg = cell('hasil_kg', null, 'AMBIGUOUS');
  second.brix = cell('brix', 13);
  const { note, issues } = mergeProduction(before, again);
  assert.deepEqual(note.cane_blocks[0].batches.map(row => row.output.hasil_kg.normalized_value), [82, 80]);
  assert.equal(note.cane_blocks[0].batches[1].brix.normalized_value, 18);
  assert.equal(hasNews(issues), false);
});

test('a correction survives every later reading, a new value elsewhere is reported', () => {
  const before = correctField(recorded([makmur]), 'cane_blocks.0.batches.0.output.hasil_kg', 88, 'OPERATOR_CORRECTION');
  const same = mergeProduction(before, page([makmur]));
  assert.equal(same.note.cane_blocks[0].batches[0].output.hasil_kg.normalized_value, 88);
  assert.equal(hasNews(same.issues), false);
  const changed = mergeProduction(before, page([kloter('MKM-260926-1A', [[1, '19:40', 85], [2, '20:15', 84]])]));
  assert.deepEqual(changed.note.cane_blocks[0].batches.map(row => row.output.hasil_kg.normalized_value), [88, 84]);
  assert.deepEqual(codes(changed.issues), ['REVISION_FIELD_CHANGED cane_blocks.0.batches.1.output.hasil_kg']);
});

test('a cropped page is matched by its stickers, not by the section number', () => {
  const { note, issues } = mergeProduction(recorded([makmur, rejo]), page([rejo, kloter('ALI-260926-1A', [[5, '23:00', 78]], { weight: 5000 })]));
  assert.equal(blocked(issues), false);
  // The page order decides which kloter the rest of a pan came from.
  assert.deepEqual(labels(note), ['MKM-260926-1A', 'REJ-260926-1A', 'ALI-260926-1A']);
  assert.deepEqual(note.cane_blocks.map(block => block.slot), [1, 2, 3]);
  assert.deepEqual(codes(issues), ['REVISION_FIELD_ADDED cane_blocks.2.cane_label']);
});

test('two different pages with one kloter are never mixed', () => {
  for (const row of [[4, '08:15', 82], [1, '08:15', 77]]) {
    const { issues } = mergeProduction(recorded([makmur]), page([kloter('MKM-260926-1A', [row])]));
    assert.equal(issues[0].code, 'ROW_MATCH_REQUIRED', row);
  }
});

test('an answered sticker is not asked again', () => {
  const answered = correctField(recorded([makmur, unread]), 'cane_blocks.1.cane_label', 'SBJ-200926-1A', 'OPERATOR_CORRECTION');
  const result = mergeProduction(answered, page([makmur, unread]));
  assert.deepEqual(labels(result.note), ['MKM-260926-1A', 'SBJ-200926-1A']);
  assert.equal(hasNews(result.issues), false);
  const open = { code: 'STICKER_RECEIPT_NOT_FOUND', severity: 'WARNING', message: '', field_path: 'cane_blocks.1.cane_label' };
  assert.deepEqual(result.follow([open]), []);
  // Once its receipt is sent, the waiting section gets its code.
  const found = mergeProduction(recorded([makmur, unread]), page([makmur, { ...unread, code: 'SBJ-200926-1A' }]));
  assert.deepEqual(labels(found.note), ['MKM-260926-1A', 'SBJ-200926-1A']);
  assert.equal(blocked(found.issues), false);
});

test('questions follow their cells when rows move', () => {
  const photo = page([rejo, kloter('MKM-260926-1A', [[1, '19:40', 82], [2, '20:15', 80]])]);
  photo.cane_blocks[1].batches.shift();
  const doubt = { code: 'OCR_VISION_DISAGREE', severity: 'WARNING', message: '', field_path: 'cane_blocks.1.batches.0.pan_number' };
  const { follow } = mergeProduction(recorded([makmur]), photo);
  assert.deepEqual(follow([doubt]).map(issue => issue.field_path), ['cane_blocks.1.batches.1.pan_number']);
});

test('a continued section finds its rows when the first section is cut off', () => {
  const long = kloter('MKM-260926-1A', [1, 2, 3, 4, 5, 6, 7].map(pan => [pan, `1${pan}:40`, 80 + pan]));
  const tail = kloter('MKM-260926-1A', [[6, '16:40', 86], [7, '17:40', 87], [1, '18:40', 79]]);
  const { note, issues } = mergeProduction(recorded([long]), page([tail]));
  assert.equal(blocked(issues), false);
  assert.deepEqual(note.cane_blocks[0].batches.map(row => row.slot), [1, 2, 3, 4, 5, 6, 7, 8]);
  const back = mergeProduction(recorded([tail]), page([long]));
  assert.deepEqual(back.note.cane_blocks[0].batches.map(row => row.slot), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test('a kept value points at where it stands on the newest photo', () => {
  const box = (asset, y) => [{ asset_id: asset, coordinate_space: 'ORIGINAL_IMAGE_NORMALIZED', bbox: [0.1, y, 0.1, 0.02] }];
  const before = recorded([makmur]);
  const after = page([makmur]);
  before.cane_blocks[0].sticker.supplier_name.evidence = box('old', 0.1);
  after.cane_blocks[0].sticker.supplier_name.evidence = box('new', 0.3);
  before.header.chef.evidence = box('old', 0.2);
  after.header.chef.evidence = box('new', 0.4);
  after.cane_blocks[0].sticker.brix = cell('brix', null, 'ILLEGIBLE');
  before.cane_blocks[0].sticker.brix.evidence = box('old', 0.5);
  const { note } = mergeProduction(before, after);
  assert.deepEqual(note.cane_blocks[0].sticker.supplier_name.evidence, box('new', 0.3));
  assert.deepEqual(note.header.chef.evidence, box('new', 0.4));
  // Nothing read on the new photo: the recorded value keeps its own box.
  assert.deepEqual(note.cane_blocks[0].sticker.brix.evidence, box('old', 0.5));
});
