const test = require('node:test');
const assert = require('node:assert/strict');
const { ensureKloterLot } = require('../dist/documents/kloter-code');

function fakeDb({ lot = null, suppliers = [] } = {}) {
  const calls = [];
  return { calls, query: async (sql, values) => {
    calls.push([sql.replace(/\s+/g, ' ').trim(), values]);
    if (/FROM sobatnira.lots/.test(sql)) return { rows: lot ? [lot] : [] };
    if (/FROM sobatnira.factories/.test(sql)) return { rows: [{ tenant_id: 'tenant' }] };
    if (/FROM sobatnira.suppliers/.test(sql)) return { rows: suppliers };
    if (/INSERT INTO sobatnira.suppliers/.test(sql)) return { rows: [{ id: 'new-supplier' }] };
    if (/INSERT INTO sobatnira.lots/.test(sql)) return { rows: [{ id: 'lot' }] };
    return { rows: [] };
  } };
}
const kloter = { code: 'RFN-171126-1A', arrived_at: '2026-11-17T13:12:33.000Z' };

test('KIRIM on a receipt makes its kloter a lot under the known supplier', async () => {
  const db = fakeDb({ suppliers: [{ id: 'arifin', name: 'P. Arifin' }] });
  assert.equal(await ensureKloterLot(db, 'factory', kloter, 'P.ARIFIN'), 'lot');
  const insert = db.calls.find(([sql]) => sql.startsWith('INSERT INTO sobatnira.lots'));
  assert.deepEqual(insert[1], ['tenant', 'factory', 'arifin', 'RFN-171126-1A', '2026-11-17T13:12:33.000Z']);
  assert.ok(!db.calls.some(([sql]) => sql.startsWith('INSERT INTO sobatnira.suppliers')));
});

test('a new sender becomes a supplier, and a kloter already a lot is left alone', async () => {
  const fresh = fakeDb();
  await ensureKloterLot(fresh, 'factory', kloter, 'P.ARIFIN');
  const supplier = fresh.calls.find(([sql]) => sql.startsWith('INSERT INTO sobatnira.suppliers'));
  assert.deepEqual(supplier[1], ['tenant', 'P.ARIFIN']);
  const existing = fakeDb({ lot: { id: 'old' } });
  assert.equal(await ensureKloterLot(existing, 'factory', kloter, 'P.ARIFIN'), 'old');
  assert.ok(!existing.calls.some(([sql]) => sql.startsWith('INSERT')));
});
