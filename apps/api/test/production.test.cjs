const assert = require('node:assert/strict');
const test = require('node:test');
const { BadRequestException } = require('@nestjs/common');
const { parseCaneTypeCreate, parseCaneTypeUpdate } = require('../dist/cane-types/cane-types.dto');
const { parseSupplierInput, parseLotInput, parseSupplierQuery, parseLotQuery, parseLotCountsQuery, timestamp } = require('../dist/production/production.dto');

const supplierId = '40000000-0000-4000-8000-000000000001';

test('lot status and count filters reject pagination and unsupported states', () => {
  assert.equal(parseLotQuery({ status: 'closed', searchMode: 'normalized' }).status, 'closed');
  assert.equal(parseLotCountsQuery({ q: 'DEMO', searchMode: 'normalized' }).q, 'DEMO');
  for (const input of [{ status: 'done' }, { searchMode: 'unknown' }]) {
    assert.throws(() => parseLotQuery(input), error => error.getStatus() === 400);
  }
  for (const input of [{ status: 'open' }, { offset: '1' }, { after: 'abc' }, { limit: '1' }]) {
    assert.throws(() => parseLotCountsQuery(input), error => error.getStatus() === 400);
  }
});

test('lot cursor validates boundary, mode and precision without changing legacy pagination', () => {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const date = '2026-11-16T01:00:00.123456Z';
  assert.deepEqual(parseLotQuery({ pagination: 'cursor', after: encode([date, supplierId]), limit: '5' }),
    { pagination: 'cursor', after: { receivedAt: date, id: supplierId }, limit: 5, offset: 0 });
  for (const input of [{ after: encode([date, supplierId]) }, { pagination: 'invalid' },
    { pagination: 'cursor', offset: '0' }, { pagination: 'cursor', after: 'garbage' },
    { pagination: 'cursor', after: encode(['2026-02-30T00:00:00.000000Z', supplierId]) },
    { pagination: 'cursor', after: encode([date, 'invalid']) }]) {
    assert.throws(() => parseLotQuery(input), error => error.getStatus() === 400);
  }
});

test('supplier input accepts basic metadata and rejects scope/role injection or invalid fields', () => {
  assert.deepEqual(parseSupplierInput({ name: '  Pemasok Sintetis  ' }), { name: 'Pemasok Sintetis' });
  assert.deepEqual(parseSupplierInput({ isActive: false }, true), { isActive: false });
  for (const input of [null, [], {}, { name: '' }, { name: 123 }, { name: 'x\u0000' },
    { name: 'x'.repeat(201) }, { name: 'X', tenantId: supplierId }, { name: 'X', role: 'owner' }, { name: 'X', isActive: false }]) {
    assert.throws(() => parseSupplierInput(input), BadRequestException);
  }
  assert.throws(() => parseSupplierInput({ isActive: 'false' }, true), BadRequestException);
});

test('cane type catalogue normalizes codes and keeps them stable during edits', () => {
  assert.deepEqual(parseCaneTypeCreate({ code: ' demo_01 ', name: ' Jenis Uji ' }), { code: 'DEMO_01', name: 'Jenis Uji' });
  assert.equal(parseCaneTypeUpdate({ isActive: false }).isActive, false);
  for (const input of [{ code: 'ß', name: 'Uji' }, { code: 'DEMO 01', name: 'Uji' }, { code: 'x'.repeat(41), name: 'Uji' },
    { code: 'DEMO', name: '\t' }, { code: 'DEMO', name: 'Uji', tenantId: supplierId }]) {
    assert.throws(() => parseCaneTypeCreate(input), BadRequestException);
  }
  for (const input of [{}, { code: 'ABC' }, { isActive: 'false' }, { name: null }]) {
    assert.throws(() => parseCaneTypeUpdate(input), BadRequestException);
  }
});

test('lot input requires a supplier and explicit event time, with an optional manual display code', () => {
  assert.deepEqual(parseLotInput({ supplierId, receivedAt: '2026-11-16T08:00:00+07:00', displayCode: ' DEMO-01 ' }), {
    supplierId, receivedAt: '2026-11-16T01:00:00.000Z', displayCode: 'DEMO-01',
  });
  assert.deepEqual(parseLotInput({ displayCode: null, version: 1 }, true), { displayCode: null, version: 1 });
  assert.throws(() => parseLotInput({ displayCode: null }, true), BadRequestException);
  assert.throws(() => parseLotInput({ displayCode: null, version: 0 }, true), BadRequestException);
  for (const input of [{ supplierId }, { receivedAt: '2026-11-16T01:00:00Z' },
    { supplierId: 'invalid', receivedAt: '2026-11-16T01:00:00Z' },
    { supplierId, receivedAt: '2026-11-16T01:00:00Z', netWeightKg: 1250 },
    { supplierId, receivedAt: '2026-11-16T01:00:00Z', factoryId: supplierId }]) {
    assert.throws(() => parseLotInput(input), BadRequestException);
  }
  assert.throws(() => parseLotInput({}, true), BadRequestException);
});

test('timestamps reject impossible dates and ambiguous local times', () => {
  for (const value of ['2026-02-30T08:00:00Z', '2025-02-29T08:00:00Z', '2026-11-16',
    '2026-11-16T08:00:00', '2026-11-16T24:00:00Z', '2026-11-16T08:60:00Z',
    '2026-11-16T08:00:00+15:00', '2026-11-16T08:00:00+14:01']) {
    assert.throws(() => timestamp(value, 'receivedAt'), BadRequestException, value);
  }
  assert.equal(timestamp('2024-02-29T08:00:00Z', 'receivedAt'), '2024-02-29T08:00:00.000Z');
});

test('list filters validate pagination, UUIDs and time bounds without accepting arbitrary fields', () => {
  assert.deepEqual(parseSupplierQuery({}), { limit: 20, offset: 0 });
  assert.deepEqual(parseSupplierQuery({ isActive: 'false', q: '%_', limit: '2', offset: '10' }), {
    limit: 2, offset: 10, q: '%_', isActive: false,
  });
  for (const input of [{ limit: '-1' }, { limit: '101' }, { offset: '1.5' }, { q: ['a', 'b'] }, { isActive: 'yes' }, { role: 'owner' }]) {
    assert.throws(() => parseSupplierQuery(input), BadRequestException);
  }
  assert.throws(() => parseLotQuery({ supplierId: 'invalid' }), BadRequestException);
  assert.throws(() => parseLotQuery({ receivedFrom: '2026-11-17T00:00:00Z', receivedBefore: '2026-11-16T00:00:00Z' }), BadRequestException);
});
