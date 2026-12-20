const test = require('node:test');
const assert = require('node:assert/strict');
const { matchSticker, resolveStickers } = require('../dist/documents/sticker-match');
const { operatorChecks } = require('../dist/documents/operator-readiness');
const { outputIssues } = require('../dist/documents/output-evidence');
const { correctField, joinSections } = require('../dist/documents/revisions');
const { validNote } = require('../dist/documents/contracts');
const { cell, pageNote } = require('./integration/document-fixture.cjs');

const receipt = (code, over = {}) => ({ document_id: code ?? 'draft', code, receipt_date: '2026-09-26', supplier: 'Kebun Makmur',
  net_weight_kg: 9500, cane_type: 'BL', brix: 18.5, ...over });
const sticker = (over = {}) => Object.fromEntries(Object.entries({ receipt_date: '2026-09-26', supplier_name: 'Kebun Makmur', brix: 18.5,
  cane_type: 'BL', net_weight_kg: 9500, ...over }).map(([key, value]) => [key, cell(key, value)]));
const status = (over, receipts) => matchSticker(sticker(over), receipts).status;

test('a sticker chooses a receipt only when the evidence leaves no other', () => {
  assert.equal(status({}, [receipt('A'), receipt('B', { net_weight_kg: 7400 })]), 'SURE');
  assert.equal(status({ supplier_name: 'Kebun Mokmur' }, [receipt('A')]), 'SURE');
  assert.equal(status({ net_weight_kg: null }, [receipt('A'), receipt('B', { net_weight_kg: 7400 })]), 'DOUBTFUL');
  assert.equal(status({}, [receipt(null)]), 'UNCONFIRMED');
  assert.equal(status({}, [receipt('A', { receipt_date: '2026-09-20', supplier: 'Kebun Rejo', net_weight_kg: 5000 })]), 'NONE');
  assert.equal(status({}, []), 'NONE');
  // Another truck of the same sender whose receipt was never sent.
  assert.equal(status({ net_weight_kg: 7400 }, [receipt('A')]), 'DOUBTFUL');
  // A second photo of a confirmed receipt is not a second delivery.
  assert.equal(status({}, [receipt(null), receipt('A')]), 'SURE');
  const many = ['A', 'B', 'C', 'D'].map((code, index) => receipt(code, { net_weight_kg: 5000 + index * 1111 }));
  assert.equal(matchSticker(sticker({ net_weight_kg: null }), many).candidates.length, 3);
});

const database = receipts => ({ query: async () => ({ rows: receipts }) });
const row = [1, '07:30', 82];
const received = ['2026-09-26', 'Kebun Makmur', 9500];

test('the kloter code becomes the label of its section', async () => {
  const note = pageNote([{ sticker: received, rows: [row] }, { sticker: ['2026-09-25', 'Kebun Rejo', null], rows: [[2, '08:30', 80]] },
    { sticker: ['2026-09-24', 'Sumber Jaya', 4321], rows: [[3, '09:30', 81]] },
    { sticker: ['2026-09-23', 'Kebun Mukmin', 6000], rows: [[4, '10:30', 79]] }], '2026-09-27');
  const rejo = { supplier: 'Kebun Rejo', receipt_date: '2026-09-25' };
  const issues = await resolveStickers(database([receipt('MKM-260926-1A'), receipt('REJ-250926-1A', rejo),
    receipt('REJ-250926-2A', { ...rejo, net_weight_kg: 7300 }),
    receipt(null, { supplier: 'Kebun Mukmin', receipt_date: '2026-09-23', net_weight_kg: 6000 })]), 'factory', note, []);
  const labels = note.cane_blocks.map(block => block.cane_label);
  assert.deepEqual(labels.map(label => [label.status, label.normalized_value]),
    [['READ', 'MKM-260926-1A'], ['AMBIGUOUS', null], ['ILLEGIBLE', null], ['ILLEGIBLE', null]]);
  assert.match(labels[0].raw_value, /Kebun Makmur/);
  assert.equal(labels[0].source, 'SYSTEM_DERIVED');
  assert.deepEqual(labels[1].alternatives.map(({ value }) => value), ['REJ-250926-1A', 'REJ-250926-2A']);
  assert.deepEqual(issues.map(({ code, field_path }) => [code, field_path]), [['STICKER_DOUBTFUL', 'cane_blocks.1.cane_label'],
    ['STICKER_RECEIPT_NOT_FOUND', 'cane_blocks.2.cane_label'], ['RECEIPT_NOT_CONFIRMED', 'cane_blocks.3.cane_label']]);
  assert.equal(issues[0].receipts[1].net_weight_kg, 7300);
  assert.deepEqual([...operatorChecks(note, issues).questions].slice(0, 3), [['cane_blocks.1.cane_label', 'STICKER_DOUBTFUL'],
    ['cane_blocks.2.cane_label', 'STICKER_RECEIPT_NOT_FOUND'], ['cane_blocks.3.cane_label', 'RECEIPT_NOT_CONFIRMED']]);
  assert.equal(validNote(note, 'PRODUCTION_NOTE'), true);
});

test('receipts outside thirty days before production are no candidates', async () => {
  for (const [date, expected] of [['2026-10-26', 'READ'], ['2026-10-27', 'ILLEGIBLE'], ['2026-09-25', 'ILLEGIBLE']]) {
    const note = pageNote([{ sticker: received, rows: [row] }], date);
    await resolveStickers(database([receipt('MKM-260926-1A')]), 'factory', note, []);
    assert.equal(note.cane_blocks[0].cane_label.status, expected, date);
  }
});

test('a section without its own day still finds a receipt of the next day', async () => {
  const blank = { production_date: null, shift: 'PAGI', chef: 'TONO' };
  const note = pageNote([{ sticker: ['2026-09-24', 'Kebun Rejo', 8640], rows: [row] }, { sticker: received, rows: [[2, '08:30', 80]], section: blank }], '2026-09-25');
  await resolveStickers(database([receipt('MKM-260926-1A')]), 'factory', note, []);
  assert.equal(note.cane_blocks[1].cane_label.normalized_value, 'MKM-260926-1A');
});

test('a written but unreadable day of a later section is asked', () => {
  const label = { status: 'READ', normalized_value: 'A', source: 'SYSTEM_DERIVED' };
  const note = pageNote([{ sticker: received, rows: [row] }, { sticker: received, rows: [[2, '08:30', 80]] }], '2026-09-27');
  note.cane_blocks.forEach(block => Object.assign(block.cane_label, label));
  note.cane_blocks[1].section.production_date = cell('production_date', '2?-09', 'ILLEGIBLE');
  note.cane_blocks[1].section.chef = cell('chef', 'T?', 'ILLEGIBLE');
  const path = 'cane_blocks.1.section.production_date';
  assert.deepEqual([...operatorChecks(note, []).questions.keys()], [path]);
  // Correcting the first day leaves the other section's own question open.
  assert.deepEqual([...operatorChecks(correctField(note, 'header.production_date', '2026-09-26', 'OPERATOR_CORRECTION'), []).questions.keys()], [path]);
  assert.equal(operatorChecks(correctField(note, path, '2026-09-28', 'OPERATOR_CORRECTION'), []).questions.size, 0);
});

test('a kloter that continues in the next section stays one block', async () => {
  const note = pageNote([{ sticker: received, rows: [1, 2, 3, 4, 5].map(pan => [pan, `0${pan}:30`, 80 + pan]) },
    { sticker: received, rows: [[6, '07:30', 86], [7, '08:30', null, null]] }, { sticker: ['2026-09-25', 'Kebun Rejo', 8640], rows: [row] }], '2026-09-27');
  const doubt = { code: 'OCR_VISION_DISAGREE', severity: 'WARNING', message: '', field_path: 'cane_blocks.1.batches.1.pan_number' };
  const other = { ...doubt, field_path: 'cane_blocks.2.batches.0.pan_number' };
  const issues = await resolveStickers(database([receipt('MKM-260926-1A'),
    receipt('REJ-250926-1A', { supplier: 'Kebun Rejo', receipt_date: '2026-09-25', net_weight_kg: 8640 })]), 'factory', note, [doubt, other]);
  assert.deepEqual(note.cane_blocks.map(block => [block.cane_label.normalized_value, block.batches.map(item => item.slot)]),
    [['MKM-260926-1A', [1, 2, 3, 4, 5, 6, 7]], ['REJ-250926-1A', [1]]]);
  assert.deepEqual(issues.map(issue => issue.field_path), ['cane_blocks.0.batches.6.pan_number', 'cane_blocks.1.batches.0.pan_number']);
  assert.equal(validNote(note, 'PRODUCTION_NOTE'), true);
});

test('two different stickers never share a receipt without asking', async () => {
  const note = pageNote([{ sticker: received, rows: [row] }, { sticker: ['2026-09-26', 'Kebun Makmur', null], rows: [[2, '08:30', 80]] }], '2026-09-27');
  const issues = await resolveStickers(database([receipt('MKM-260926-1A')]), 'factory', note, []);
  assert.deepEqual(note.cane_blocks.map(block => block.cane_label.status), ['READ', 'AMBIGUOUS']);
  assert.deepEqual(issues.map(({ code }) => code), ['STICKER_DOUBTFUL']);
  // The operator answers that it is the same cane.
  const answered = correctField(note, 'cane_blocks.1.cane_label', 'MKM-260926-1A', 'OPERATOR_CORRECTION');
  assert.equal(operatorChecks(answered, []).questions.has('cane_blocks.1.cane_label'), false);
  assert.deepEqual(joinSections(answered, [{ ...issues[0], field_path: 'cane_blocks.1.batches.0.output.grade' }]).map(issue => issue.field_path),
    ['cane_blocks.0.batches.1.output.grade']);
  assert.deepEqual(answered.cane_blocks.map(block => block.batches.map(item => item.row_reference)), [['ROW-1', 'ROW-2']]);
});

test('only fields that decide the record are asked', () => {
  const page = rows => {
    const note = pageNote([{ sticker: received, rows }]);
    note.cane_blocks[0].cane_label = cell('cane_label', 'MKM-260926-1A');
    return note;
  };
  const asked = note => [...operatorChecks(note, outputIssues(note, 'submission')).questions.keys()].map(path => path.split('.').at(-1));
  assert.deepEqual(asked(page([[1, '07:30', 82, 'AP', 115, { cooking: { gamping: cell('gamping', null, 'ILLEGIBLE') },
    output: { tambah_kg: cell('tambah_kg', null, 'AMBIGUOUS') } }]])), []);
  assert.deepEqual(asked(page([[1, '07:30', 82, null]])), []);
  assert.equal(outputIssues(page([[1, '07:30', 82, null]]), 'submission').some(issue => issue.field_path.endsWith('grade')), false);
  assert.deepEqual(asked(page([[1, '07:30', cell('hasil_kg', null, 'ILLEGIBLE')]])), ['hasil_kg']);
  assert.deepEqual(asked(page([[1, '07:30', 82, cell('grade', null, 'ILLEGIBLE')]])), ['grade']);
  assert.deepEqual(asked(page([[null, null, 82]])), ['pan_number', 'jam_turun']);
  assert.deepEqual(asked(page([[1, null, null, null]])), []);
});

test('the page date comes from the sticker TGL. PROD. when the TGL column is unclear', () => {
  const { stickerProductionDate } = require('../dist/documents/sticker-match');
  const note = pageNote([{ sticker: ['2026-11-17', 'P. Ari Fin', 9100], rows: [[1, '19:25', 257]] }], '2026-11-17');
  note.header.production_date = cell('production_date', '17 u', 'AMBIGUOUS');
  note.cane_blocks[0].section.production_date = cell('production_date', '17 u', 'AMBIGUOUS');
  note.header.production_date.evidence = [{ asset_id: 'a', coordinate_space: 'ORIGINAL_IMAGE_NORMALIZED', bbox: [0.08, 0.2, 0.03, 0.02] }];
  const kept = { code: 'OCR_VISION_DISAGREE', severity: 'WARNING', message: 'x', field_path: 'cane_blocks.0.batches.0.brix' };
  const issues = stickerProductionDate(note, [kept, ...['header', 'cane_blocks.0.section'].map(root =>
    ({ code: 'OCR_VISION_DISAGREE', severity: 'WARNING', message: 'x', field_path: `${root}.production_date` }))]);
  for (const field of [note.header.production_date, note.cane_blocks[0].section.production_date]) {
    assert.deepEqual([field.status, field.normalized_value, field.source, field.raw_value], ['READ', '2026-11-17', 'SYSTEM_DERIVED', '17 u']);
  }
  assert.deepEqual(note.header.production_date.evidence[0].bbox, [0.08, 0.2, 0.03, 0.02]);
  assert.deepEqual(issues, [kept]);
});

test('a readable TGL column or disagreeing stickers keep the page date as read', () => {
  const { stickerProductionDate } = require('../dist/documents/sticker-match');
  const read = pageNote([{ sticker: ['2026-11-17', 'P. Ari Fin', 9100], rows: [[1, '19:25', 257]] }], '2026-11-18');
  stickerProductionDate(read, []);
  assert.equal(read.header.production_date.normalized_value, '2026-11-18');
  const two = pageNote([{ sticker: ['2026-11-17', 'A', 9100], rows: [[1, '19:25', 257]] },
    { sticker: ['2026-11-18', 'B', 9100], rows: [[2, '20:25', 257]] }], '2026-11-17');
  two.header.production_date = cell('production_date', '17 u', 'AMBIGUOUS');
  stickerProductionDate(two, []);
  assert.equal(two.header.production_date.status, 'AMBIGUOUS');
});

test('OCR text in the kloter place of a stickered section is never kept', () => {
  const { ignoreStickerLabelReading } = require('../dist/documents/sticker-match');
  const note = pageNote([{ sticker: ['2026-11-17', 'P. Ari Fin', 9100], rows: [[1, '19:25', 257]] }, { sticker: ['2026-11-17', 'Rejo', 8000], rows: [[2, '20:25', 257]] }], '2026-11-17');
  delete note.cane_blocks[1].sticker;
  note.cane_blocks[1].cane_label = cell('cane_label', 'MKM-260926-1A');
  note.cane_blocks[0].cane_label = cell('cane_label', 'TGL PROD. : 17-11-', 'AMBIGUOUS');
  note.cane_blocks[0].cane_label.evidence = [{ asset_id: 'a', coordinate_space: 'ORIGINAL_IMAGE_NORMALIZED', bbox: [0.1, 0.1, 0.1, 0.1] }];
  note.cane_blocks[0].cane_label.alternatives = [{ value: 'X', source: 'PADDLE_OCR', confidence: null }];
  const handwritten = structuredClone(note.cane_blocks[1].cane_label);
  const other = { code: 'OCR_VISION_DISAGREE', severity: 'WARNING', message: 'x', field_path: 'cane_blocks.1.cane_label' };
  const issues = ignoreStickerLabelReading(note, [other,
    { code: 'AMBIGUOUS_FIELD', severity: 'WARNING', message: 'x', field_path: 'cane_blocks.0.cane_label' }]);
  const label = note.cane_blocks[0].cane_label;
  assert.deepEqual([label.status, label.raw_value, label.normalized_value, label.evidence, label.alternatives],
    ['NOT_PRESENT', null, null, [], undefined]);
  assert.deepEqual(note.cane_blocks[1].cane_label, handwritten);
  assert.deepEqual(issues, [other]);
});
