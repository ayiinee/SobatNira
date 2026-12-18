const test = require('node:test');
const assert = require('node:assert/strict');
const { arrival, codePrefix, matchSupplier, supplierKey } = require('../dist/documents/kloter-code');

test('a kloter code starts with the sender, not their title', () => {
  assert.equal(codePrefix('Kebun Makmur'), 'MKM');
  assert.equal(codePrefix('Kebun Rejo'), 'REJ');
  assert.equal(codePrefix('P. Ali'), 'ALI');
  assert.equal(codePrefix('Bu Io'), 'IOX');
  assert.equal(codePrefix('Pak'), 'PAK');
  assert.equal(codePrefix('99'), 'XXX');
  assert.equal(supplierKey('P.Makmur'), supplierKey('Pak  MAKMUR'));
  assert.notEqual(supplierKey('Makmur'), supplierKey('Mukmin'));
});

test('a misread sender becomes a known supplier only when one is close', () => {
  assert.equal(matchSupplier('Kebun Mokmur', ['Kebun Makmur', 'Kebun Rejo']), 'Kebun Makmur');
  assert.equal(matchSupplier('P.Makmur', ['Pak Makmur', 'Kebun Rejo']), 'Pak Makmur');
  assert.equal(matchSupplier('Rojo', ['Rejo', 'Roja']), null);
  assert.equal(matchSupplier('Ali', ['Adi']), null);
  assert.equal(matchSupplier('Sumber Jaya', ['Kebun Makmur']), null);
});

test('arrival is the moment of KIRIM, estimated when the receipt is from another day', () => {
  assert.deepEqual(arrival('2026-09-26', new Date('2026-09-26T07:32:00Z')), { at: '2026-09-26T07:32:00.000Z', estimated: false });
  assert.deepEqual(arrival('2026-09-26', new Date('2026-09-28T07:32:00Z')), { at: '2026-09-26T07:32:00.000Z', estimated: true });
  // 18:30 UTC is already the next day at the factory.
  assert.deepEqual(arrival('2026-09-27', new Date('2026-09-26T18:30:00Z')), { at: '2026-09-26T18:30:00.000Z', estimated: false });
});
