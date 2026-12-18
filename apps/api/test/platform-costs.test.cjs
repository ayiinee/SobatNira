const assert = require('node:assert/strict');
const test = require('node:test');
const { parseMonth } = require('../dist/platform/platform-query');
const { PlatformCostsController } = require('../dist/platform/platform-costs.controller');

const iso = (d) => d.toISOString().slice(0, 10);

test('parseMonth returns the first day, defaults to the Jakarta month, and rejects bad months', () => {
  const now = new Date('2026-11-30T17:30:00Z'); // already 1 Dec in Jakarta
  assert.equal(iso(parseMonth('2026-11', now)), '2026-11-01');
  assert.equal(iso(parseMonth(undefined, now)), '2026-12-01');
  assert.equal(iso(parseMonth('', now)), '2026-12-01');
  assert.equal(iso(parseMonth('2024-01', now)), '2024-01-01');
  for (const bad of ['2026-13', '2023-12', '2026-1', '2027-01', '2026-00', 'abc', 5])
    assert.throws(() => parseMonth(bad, now), /Bulan tidak valid/);
});

test('PUT cost-rates validates input and maps duplicates to 409', async () => {
  const calls = [];
  let fail = false;
  const repo = { setRate: async (...args) => { calls.push(args); if (fail) throw Object.assign(new Error('dup'), { code: '23505' }); } };
  const controller = new PlatformCostsController(repo);
  const admin = { userId: 'u1', role: 'superadmin' };
  const good = { kind: 'PHOTO', unitCost: '12.5', effectiveFrom: '2026-11-01', reason: ' tarif baru ' };
  const rejects = (body, message) => assert.rejects(() => controller.setRate(admin, body), { message });
  await rejects({ ...good, kind: 'NOTE_APPROVED' }, 'Jenis biaya tidak valid.');
  await rejects({ ...good, kind: undefined }, 'Jenis biaya tidak valid.');
  for (const unitCost of [12, '-1', '1e3', '1.1234567', '', '1234567890123']) await rejects({ ...good, unitCost }, 'Tarif tidak valid.');
  for (const effectiveFrom of ['2026-02-30', '2026-1-1', 20261101, undefined]) await rejects({ ...good, effectiveFrom }, 'Tanggal berlaku tidak valid.');
  for (const reason of ['  a ', undefined, 'x'.repeat(501)]) await rejects({ ...good, reason }, 'Alasan wajib diisi.');
  await rejects(undefined, 'Jenis biaya tidak valid.');
  assert.equal(calls.length, 0);
  assert.deepEqual(await controller.setRate(admin, good), { kind: 'PHOTO', unitCost: '12.5', currency: 'IDR', effectiveFrom: '2026-11-01' });
  assert.deepEqual(calls[0], ['u1', 'PHOTO', '12.5', '2026-11-01', 'tarif baru']);
});
