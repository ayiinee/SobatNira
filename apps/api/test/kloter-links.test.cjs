const test = require('node:test');
const assert = require('node:assert/strict');
const { kloterLinks } = require('../dist/documents/kloter-links');
const { Review } = require('../dist/documents/review');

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

test('review list exposes linked lots, provisional codes and unresolved notes separately', async () => {
  const tasks = [
    { id: 'linked', document_id: 'production', factory_id: 'factory', document_type: 'PRODUCTION_NOTE',
      extraction: { document_type: 'PRODUCTION_NOTE', header: { production_date: field('2026-11-16') },
        cane_blocks: [{ cane_label: field('K-123'), batches: [] }] } },
    { id: 'draft', document_id: 'truck', assigned_code: 'K-124', factory_id: 'factory', document_type: 'TRUCK_ARRIVAL_NOTE',
      extraction: { document_type: 'TRUCK_ARRIVAL_NOTE', header: {} } },
    { id: 'unresolved', document_id: 'unknown', factory_id: 'factory', document_type: 'UNKNOWN', extraction: null },
  ];
  const review = new Review({
    query: async (sql, args) => {
      if (sql.includes('WITH page AS MATERIALIZED')) return { rows: tasks };
      if (sql.includes('WITH codes AS')) {
        return { rows: [{ owner_id: 'production', kind: 'lot', code: 'K123',
          item: { id: 'lot-123', code: 'K-123', received_at: '2026-11-16T00:00:00Z' } }] };
      }
      if (sql.includes('WITH requests AS')) return { rows: [] };
      assert.fail('Unexpected query');
    },
  });
  const result = await review.list('user', 'PENDING_VALIDATION', 1, 20, undefined, undefined, { lotContext: true });
  assert.deepEqual(result.items.map(task => task.lot_context), [
    { references: [{ code: 'K-123', lot_id: 'lot-123' }], unresolved: false },
    { references: [{ code: 'K-124', lot_id: null }], unresolved: false },
    { references: [], unresolved: true },
  ]);
  assert.ok(result.items.every(task => !('extraction' in task) && !('assigned_code' in task)));
});

test('one review page batches candidates across factories without mixing identical codes', async () => {
  const tasks = Array.from({ length: 100 }, (_, i) => ({
    id: String(i), document_id: 'doc-' + i, factory_id: 'factory-' + (i % 2),
    document_type: 'TRUCK_ARRIVAL_NOTE', assigned_code: 'K-100',
    extraction: { document_type: 'TRUCK_ARRIVAL_NOTE', header: { kloter_code: field('K-100') } },
  }));
  const calls = [];
  const review = new Review({ query: async (sql, args) => {
    calls.push(args);
    if (sql.includes('WITH page AS MATERIALIZED')) return { rows: tasks };
    if (sql.includes('WITH codes AS')) {
      assert.deepEqual(args[0], tasks.map(row => row.factory_id));
      assert.equal(args[4], false);
      return { rows: [
        { owner_id: 'doc-0', kind: 'lot', code: 'K100', item: { id: 'own', intake_document_id: 'doc-0' } },
        { owner_id: 'doc-1', kind: 'note', code: 'K100', item: { document_id: 'other' } },
      ] };
    }
    assert.ok(sql.includes('WITH requests AS'));
    assert.equal(args[0].length, 98);
    return { rows: [
      { document_id: 'doc-2', id: 'a' }, { document_id: 'doc-2', id: 'b' },
      { document_id: 'doc-3', id: 'c', intake_document_id: 'other' },
      { document_id: 'doc-4', id: 'new' },
    ] };
  } });
  const result = await review.list('user', 'PENDING_VALIDATION', 1, 100, undefined, undefined, { lotContext: true });
  assert.equal(calls.length, 3);
  assert.deepEqual(result.items.slice(0, 6).map(row => row.lot_context.unresolved), [false,true,true,true,false,false]);
  assert.equal(result.items[4].lot_context.references[0].lot_id, 'new');
  assert.equal(result.items[5].lot_context.references[0].lot_id, null);
  const plain = await review.list('user', 'PENDING_VALIDATION', 1, 100);
  assert.equal(calls.length, 4);
  assert.ok(plain.items.every(row => !('lot_context' in row) && !('assigned_code' in row)));
});
