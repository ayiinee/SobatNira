const test = require('node:test');
const assert = require('node:assert/strict');
const { blockBatches, gradePrice, noteBatchId } = require('../dist/production/note-batches');

const read = (value, extra = {}) => ({ status: 'READ', normalized_value: value, ...extra });
const row = (pan, isi, hasil, grade, jam) => ({ row_reference: `r${pan}`, pan_number: read(String(pan)),
  cooking: { isi_kg: read(isi, { unit: 'kg' }), jam_turun: read(jam) },
  output: { grade: read(grade), hasil_kg: read(hasil, { unit: 'kg' }) } });
const lot = { tenant_id: 't', factory_id: 'f', id: 'lot', display_code: 'RFN-171126-1A' };
const note = { documentId: 'doc', revisionId: 'rev', createdAt: '2026-11-17T12:00:00Z', extraction: {
  header: { production_date: read('2026-11-17') },
  cane_blocks: [{ cane_label: read('OTHER-1A'), batches: [row(9, 100, 30, 'B', '08:00')] },
    { cane_label: read('RFN-171126-1A', { source: 'SYSTEM_DERIVED' }), production_date: read('2026-11-17'),
      batches: [row(1, 200, 257, 'AP', '19:25'), row(2, 210, 250, 'C', '20:40')] }] } };

test('each wok row of the kloter block becomes a batch with nira from isi wajan', () => {
  const batches = blockBatches(note, lot);
  assert.deepEqual(batches.map(b => [b.code, b.wok_number, b.quantity_ml, b.physical_weight_kg, b.grade]), [
    ['RFN-171126-1A-B1', 1, '200000', '257', { code: 'A', price: '20000' }],
    ['RFN-171126-1A-B2', 2, '210000', '250', { code: 'C', price: '15000' }]]);
  assert.equal(batches[0].occurred_at, '2026-11-17T12:25:00.000Z');
  assert.equal(batches[0].id, noteBatchId('doc', 'RFN-171126-1A', 'r1'));
  assert.match(batches[0].id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(blockBatches(note, { ...lot, display_code: 'NONE-1A' }).length, 0);
});

test('grades take the development prices, unknown grades have none', () => {
  assert.deepEqual(gradePrice('b'), { code: 'B', price: '18000' });
  assert.equal(gradePrice('X'), null);
  assert.equal(gradePrice(null), null);
});

test('approving the milling turns the note rows into official draft batches with the same ids', async () => {
  const { createNoteBatches, noteBatchId: id } = require('../dist/production/note-batches');
  const calls = [];
  const db = { query: async (sql, values) => { calls.push([sql.replace(/\s+/g, ' ').trim(), values]); return { rows: [] }; } };
  const created = await createNoteBatches(db, { tenantId: 't', factoryId: 'f', userId: 'admin' },
    { documentId: 'doc', revisionId: 'rev', extraction: note.extraction }, 'lot', 'RFN-171126-1A', '2026-11-17T13:00:00.000Z');
  assert.equal(created, 2);
  const inserts = calls.filter(([sql]) => sql.includes('api_create_batch'));
  const [values, grade, weight, price] = inserts[0][1];
  const batch = JSON.parse(values);
  assert.equal(batch.id, id('doc', 'RFN-171126-1A', 'r1'));
  assert.deepEqual([batch.lot_id, batch.code, batch.quantity_ml, batch.physical_weight_kg, batch.created_by, batch.source_row],
    ['lot', 'RFN-171126-1A-B1', '200000', '257', 'admin', 'r1']);
  // A row cooked before the milling was booked is dated at the milling.
  assert.equal(batch.occurred_at, '2026-11-17T13:00:00.000Z');
  assert.deepEqual([grade, weight, price], ['A', '257', '20000']);
  assert.ok(batch.input_hash);
});
