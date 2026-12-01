const test = require('node:test');
const assert = require('node:assert/strict');
const { kloterLinks } = require('../dist/documents/kloter-links');

const field = normalized_value => ({ raw_value: String(normalized_value), normalized_value, status: 'READ',
  source: 'PADDLE_OCR', unit: null, confidence: 1, evidence: [] });
const database = rows => {
  const calls = [];
  return { calls, query: async (sql, args) => { calls.push(args); return { rows }; } };
};

test('production blocks link by written code, flag waiting or repeated kloter and early production', async () => {
  const block = (code, batches = []) => ({ cane_label: field(code), batches });
  const note = { document_type: 'PRODUCTION_NOTE', header: { production_date: field('2026-11-16') }, cane_blocks: [
    block('K-247', [{ pan_number: field('1'), cooking: { jam_turun: field('12:15') } },
      { pan_number: field('2'), cooking: { jam_turun: field('13:19') } }]),
    block('k 248'), block('K-249'), block('K-250')] };
  const db = database([
    // 23:00 UTC on 16 Nov is 17 Nov in the factory's time zone, after the production date.
    { kind: 'lot', code: 'K247', item: { id: 'lot-1', received_at: '2026-11-16T23:00:00Z', milled: false } },
    { kind: 'row', code: 'K247', item: { pan: '1', finish: '12:15' } },
    { kind: 'note', code: 'K248', item: { document_id: 'truck-2', lot_id: null, header: {
      arrival_date: field('2026-11-15'), supplier_name: field('Kebun Rejo'), net_weight_kg: field(900) } } },
    { kind: 'lot', code: 'K249', item: { id: 'a' } }, { kind: 'lot', code: 'K249', item: { id: 'b' } },
  ]);
  const links = await kloterLinks(db, 'factory', 'document', note);
  assert.deepEqual(db.calls[0][1], ['K247', 'K248', 'K249', 'K250']);
  assert.deepEqual(links.map(link => [link.block, link.code, link.status]),
    [[0, 'K-247', 'MATCHED'], [1, 'k 248', 'PENDING'], [2, 'K-249', 'AMBIGUOUS'], [3, 'K-250', 'UNMATCHED']]);
  assert.equal(links[0].date_conflict, true);
  assert.deepEqual(links[0].duplicate_rows, [0]);
  assert.deepEqual([links[1].days, links[1].truck.supplier, links[1].truck.net_weight_kg], [1, 'Kebun Rejo', 900]);
});

test('a truck note code is new, waiting for its lot, or already used', async () => {
  const truck = { document_type: 'TRUCK_ARRIVAL_NOTE', header: { kloter_code: field('K-247') } };
  const status = async rows => (await kloterLinks(database(rows), 'factory', 'document', truck))[0].status;
  assert.equal(await status([]), 'UNMATCHED');
  assert.equal(await status([{ kind: 'lot', code: 'K247', item: { id: 'lot', intake_document_id: null } }]), 'MATCHED');
  assert.equal(await status([{ kind: 'lot', code: 'K247', item: { id: 'lot', intake_document_id: 'document' } }]), 'MATCHED');
  assert.equal(await status([{ kind: 'lot', code: 'K247', item: { id: 'lot', intake_document_id: 'other' } }]), 'DUPLICATE');
  assert.equal(await status([{ kind: 'note', code: 'K247', item: { document_id: 'other', lot_id: null, header: {} } }]), 'DUPLICATE');
  assert.deepEqual(await kloterLinks(database([]), 'factory', 'document',
    { document_type: 'TRUCK_ARRIVAL_NOTE', header: {} }), []);
});
