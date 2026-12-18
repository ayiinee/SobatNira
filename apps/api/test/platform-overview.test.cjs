require('reflect-metadata');
const assert = require('node:assert/strict');
const test = require('node:test');
const { RequestMethod } = require('@nestjs/common/enums/request-method.enum');
const { ACCESS_POLICY } = require('../dist/auth/auth.decorators');
const { PlatformOverviewController } = require('../dist/platform/platform-overview.controller');
const { monthDays, parseMonthRange, parseRange } = require('../dist/platform/platform-query');

const NOW = new Date('2026-12-13T05:00:00Z');
const rejects = (fn) => assert.throws(fn, { status: 400, message: 'Rentang bulan tidak valid.' });

function setup({ approved = 4, items = [], months = [{ month: '2025-02', mrr: '300000.00', payingTenants: 2, logoChurn: 0.5, nrr: 1.2 }] } = {}) {
  const calls = {};
  const rec = (name, result) => async (...args) => { calls[name] = args; return result; };
  const controller = new PlatformOverviewController(
    { adoption: rec('adoption', { weeklyActiveFactories: 7 }), aiQuality: rec('aiQuality', { approved, approvedWithoutCorrection: approved ? 3 : 0 }) },
    { costs: rec('costs', { totals: { variableCost: '10.00', costPerNote: '2.50', missingRates: ['OCR'] } }) },
    { quota: rec('quota', { items }) },
    { revenue: rec('revenue', { currency: 'IDR', months, tenants: [] }) });
  return { calls, controller };
}

test('monthDays covers the whole Jakarta month', () => {
  assert.deepEqual(monthDays(new Date(Date.UTC(2025, 1, 1))), { from: '2025-02-01', to: '2025-02-28' });
  assert.equal(monthDays(new Date(Date.UTC(2024, 1, 1))).to, '2024-02-29');
});

test('parseMonthRange defaults to the last 12 months', () => {
  const r = parseMonthRange(undefined, undefined, NOW);
  assert.equal(r.from.toISOString().slice(0, 7), '2026-01');
  assert.equal(r.to.toISOString().slice(0, 7), '2026-12');
  rejects(() => parseMonthRange('2025-05', '2025-01', NOW));
  rejects(() => parseMonthRange('2024-01', '2026-01', NOW)); // 25 months
  assert.doesNotThrow(() => parseMonthRange('2024-12', '2026-11', NOW)); // 24 months
});

test('overview takes every number from the detail repositories', async () => {
  const { calls, controller } = setup({ items: [{ level: 'EXCEEDED', plan: {} }, { level: 'WARNING', plan: {} }, { level: null, plan: null }] });
  const res = await controller.overview('2025-02');
  assert.deepEqual(calls.adoption[0], parseRange('2025-02-01', '2025-02-28'));
  assert.deepEqual(calls.aiQuality, [parseRange('2025-02-01', '2025-02-28'), null]);
  assert.equal(calls.costs[0], null);
  assert.equal(calls.costs[1].toISOString(), '2025-02-01T00:00:00.000Z');
  assert.equal(calls.revenue[0].toISOString(), '2025-02-01T00:00:00.000Z');
  assert.equal(calls.revenue[1], calls.revenue[0]);
  assert.deepEqual(res, { month: '2025-02', from: '2025-02-01', to: '2025-02-28', weeklyActiveFactories: 7, approvedNotes: 4,
    approvedWithoutCorrection: 3, noCorrectionShare: 0.75, variableCost: '10.00', costPerNote: '2.50', missingRates: ['OCR'],
    quota: { exceeded: 1, warning: 1, noPlan: 1, total: 3 },
    revenue: { mrr: '300000.00', payingTenants: 2, logoChurn: 0.5, nrr: 1.2 } });
});

test('overview handles an empty month', async () => {
  const { controller } = setup({ approved: 0, months: [{ month: '2025-02', mrr: '0.00', payingTenants: 0, logoChurn: null, nrr: null }] });
  const res = await controller.overview('2025-02');
  assert.equal(res.noCorrectionShare, null);
  assert.deepEqual(res.quota, { exceeded: 0, warning: 0, noPlan: 0, total: 0 });
  assert.deepEqual(res.revenue, { mrr: '0.00', payingTenants: 0, logoChurn: null, nrr: null });
});

test('overview routes are platform-only GETs', () => {
  const proto = PlatformOverviewController.prototype;
  for (const name of ['overview', 'revenue']) {
    assert.equal(Reflect.getMetadata('method', proto[name]), RequestMethod.GET, name);
    assert.deepEqual(Reflect.getMetadata(ACCESS_POLICY, proto[name]), { kind: 'platform', module: 'overview' }, name);
  }
});
