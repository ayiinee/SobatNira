const test = require('node:test');
const assert = require('node:assert/strict');
const { enrollOpenOperator } = require('../dist/documents/open-operators');

function fakeDb(rowCount = 1) {
  const calls = [];
  return { calls, query: async (sql, args) => { calls.push({ sql, args }); return { rowCount, rows: [] }; } };
}

test('open enrollment stays off without a factory', async () => {
  const db = fakeDb();
  assert.equal(await enrollOpenOperator(db, '+6281234567890', {}), false);
  assert.equal(await enrollOpenOperator(db, '+6281234567890', { OPEN_OPERATOR_FACTORY_ID: '  ' }), false);
  assert.equal(db.calls.length, 0);
});

test('open enrollment adds an unknown number to the configured factory only', async () => {
  const db = fakeDb();
  const factory = '5a000000-0000-4000-8000-000000000002';
  assert.equal(await enrollOpenOperator(db, '+6281234567890', { OPEN_OPERATOR_FACTORY_ID: factory }), true);
  assert.deepEqual(db.calls[0].args, [factory, '+6281234567890']);
  // A known number, even a deactivated one, is left as it is.
  assert.match(db.calls[0].sql, /ON CONFLICT \(phone_e164\) DO NOTHING/);
  assert.equal(await enrollOpenOperator(fakeDb(0), '+6281234567890', { OPEN_OPERATOR_FACTORY_ID: factory }), false);
});

test('open enrollment ignores malformed numbers', async () => {
  const db = fakeDb();
  for (const phone of ['', '081234567890', '+0812345678', 'abc']) {
    assert.equal(await enrollOpenOperator(db, phone, { OPEN_OPERATOR_FACTORY_ID: 'x' }), false);
  }
  assert.equal(db.calls.length, 0);
});
