const test = require('node:test');
const assert = require('node:assert/strict');
const { groupKloterReviews } = require('../dist/documents/kloter-reviews');

const cell = (value, status = 'READ') => ({ status, normalized_value: value });
const receipt = { task_id: 't1', document_id: 'd1', status: 'PENDING_VALIDATION', document_type: 'TRUCK_ARRIVAL_NOTE',
  version: 1, received_at: '2026-12-19T13:11:09Z', receipt_code: 'RFN-171126-1A', arrived_at: '2026-11-17T13:12:33Z',
  extraction: { header: { supplier_name: cell('ARIFIN'), net_weight_kg: cell(9100), cane_type: cell('CN'), brix: cell(20),
    arrival_date: cell('2026-11-17') } } };
const row = (pan, time, grade, kg) => ({ pan_number: cell(pan), cooking: { jam_turun: cell(time) },
  output: { grade: cell(grade), hasil_kg: cell(kg) } });
const production = (label, rows, over = {}) => ({ task_id: 't2', document_id: 'd2', status: 'PENDING_VALIDATION',
  document_type: 'PRODUCTION_NOTE', version: 4, received_at: '2026-12-19T13:14:51Z', receipt_code: null, arrived_at: null,
  extraction: { cane_blocks: [{ cane_label: label, batches: rows }] }, ...over });

test('a receipt waiting for approval is a kloter with no batches yet', () => {
  assert.deepEqual(groupKloterReviews([receipt]), [{ code: 'RFN-171126-1A', supplier: 'ARIFIN', received_at: '2026-11-17T13:12:33Z',
    net_weight_kg: 9100, cane_type: 'CN', brix: 20, batches: [],
    notes: [{ task_id: 't1', document_id: 'd1', document_type: 'TRUCK_ARRIVAL_NOTE', status: 'PENDING_VALIDATION', version: 1,
      received_at: '2026-12-19T13:11:09Z' }] }]);
});

test('a production note fills the batches of its kloter', () => {
  const [kloter] = groupKloterReviews([receipt, production(cell('RFN-171126-1A'), [row(1, '19:25', 'AP', 257), row(2, '19:45', 'AP', 257)])]);
  assert.deepEqual(kloter.batches, [{ pan: 1, jam_turun: '19:25', grade: 'AP', hasil_kg: 257 }, { pan: 2, jam_turun: '19:45', grade: 'AP', hasil_kg: 257 }]);
  assert.deepEqual(kloter.notes.map(note => note.document_type), ['TRUCK_ARRIVAL_NOTE', 'PRODUCTION_NOTE']);
});

test('a note whose kloter is not known yet still waits on its own card', () => {
  const unknown = groupKloterReviews([production(cell(null, 'ILLEGIBLE'), [row(1, '19:25', 'AP', 257)])]);
  assert.equal(unknown.length, 1);
  assert.equal(unknown[0].code, null);
  assert.equal(unknown[0].batches.length, 1);
  assert.equal(unknown[0].notes[0].task_id, 't2');
});
