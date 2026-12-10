const test = require('node:test');
const assert = require('node:assert/strict');
const { juiceSuggestions } = require('../dist/documents/production-milling');
const { finishDates } = require('../dist/production/batch-sources');
const { cell, pageNote } = require('./integration/document-fixture.cjs');

const labelled = (sections) => {
  const note = pageNote(sections.map(rows => ({ sticker: ['2026-11-16', 'Kebun Makmur', 9500], rows })));
  note.cane_blocks.forEach((block, index) => { block.cane_label = cell('cane_label', `K-${index + 1}`); });
  return note;
};
const row = (isi, previous) => [1, '07:30', 82, 'AP', isi, previous === undefined ? {} : { cooking: { isi_previous_kg: previous } }];

test('litres are suggested from the ISI each kloter really used', () => {
  assert.deepEqual(juiceSuggestions(labelled([[row(115), row(115), row(115)]])), { 'K-1': 345 });
  // "45 + 70" starts the second kloter with the rest of the first.
  assert.deepEqual(juiceSuggestions(labelled([[row(115)], [row(115, 45), row(115)]])), { 'K-1': 160, 'K-2': 185 });
  assert.deepEqual(juiceSuggestions(labelled([[row(null)], [row(115)]])), { 'K-2': 115 });
  assert.deepEqual(juiceSuggestions({ document_type: 'TRUCK_ARRIVAL_NOTE', header: {} }), {});
});

test('a cooking after midnight belongs to the next day', () => {
  assert.deepEqual(finishDates(['23:20', '00:40', null, '01:30'], '2026-11-30'), ['2026-11-30', '2026-12-01', null, '2026-12-01']);
  assert.deepEqual(finishDates(['19:40', '19:15'], '2026-11-16'), ['2026-11-16', '2026-11-16']);
  assert.deepEqual(finishDates(['19:40'], null), [null]);
});
