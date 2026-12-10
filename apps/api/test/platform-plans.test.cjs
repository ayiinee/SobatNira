const assert = require('node:assert/strict');
const test = require('node:test');
const { PlatformPlansController } = require('../dist/platform/platform-plans.controller');
const { PlatformPlansRepository, money } = require('../dist/platform/platform-plans.repository');

const admin = { userId: '11111111-1111-4111-8111-111111111111', role: 'superadmin' };
const KEY = '22222222-2222-4222-8222-222222222222';
const ID = '33333333-3333-4333-8333-333333333333';
const PLAN = { code: 'BASIC', name: 'Dasar', noteQuota: 100, aiReportQuota: 5, monthlyPrice: '1000,5', overageNotePrice: '500', isActive: true };

function setup() {
  const calls = [];
  const rec = (name, result) => async (...args) => { calls.push([name, args]); return result; };
  const repository = {
    plans: async () => [{ id: ID, code: 'BASIC' }],
    savePlan: rec('savePlan', { ok: true, planId: ID, changed: true }),
    subscribe: rec('subscribe', { ok: true, subscriptionId: ID }),
    createInvoice: rec('createInvoice', { ok: true, invoiceId: ID, number: 'SN-202612-00001' }),
    updateInvoice: rec('updateInvoice', { ok: true, status: 'ISSUED', changed: true }),
    setSetting: rec('setSetting', { ok: true, key: 'stuck_job_minutes', value: 20, changed: true }),
  };
  return { calls, controller: new PlatformPlansController(repository) };
}
const sub = { planId: ID, status: 'ACTIVE', startsOn: '2026-12-01' };
const rejects = (fn, message) => assert.rejects(fn, { status: 400, message });

test('money columns are 2-decimal strings', async () => {
  assert.equal(money('10000'), '10000.00');
  assert.equal(money('10000.50'), '10000.50');
  assert.equal(money(7), '7.00');
  const repo = new PlatformPlansRepository({ query: async () => ({ rows: [{ id: ID, code: 'A1', name: 'n', note_quota: 1, ai_report_quota: 0,
    monthly_price: '5.00', overage_note_price: '0.00', is_active: true }] }) });
  assert.deepEqual(await repo.plans(), [{ id: ID, code: 'A1', name: 'n', noteQuota: 1, aiReportQuota: 0, monthlyPrice: '5.00', overageNotePrice: '0.00', isActive: true }]);
  const { controller, calls } = setup();
  await controller.createPlan(admin, KEY, { ...PLAN, monthlyPrice: '1000,5' });
  assert.equal(calls[0][1][4].monthlyPrice, '1000.5');
});

test('quota item without plan keeps plan null', async () => {
  const item = { factoryId: ID, plan: null, status: null, level: null };
  const repo = new PlatformPlansRepository({ query: async () => ({ rows: [{ result: { items: [item] } }] }) });
  assert.equal((await repo.quota('2026-12-01')).items[0].plan, null);
});

test('missing Idempotency-Key is 400 on every POST/PUT', async () => {
  const { controller, calls } = setup();
  const inv = { factoryId: ID, period: '2026-12', amount: '1' };
  for (const key of [undefined, '', 'abc']) for (const fn of [
    () => controller.createPlan(admin, key, PLAN), () => controller.updatePlan(admin, key, ID, { ...PLAN, isActive: true }),
    () => controller.subscribe(admin, key, ID, sub), () => controller.createInvoice(admin, key, inv),
    () => controller.updateInvoice(admin, key, ID, {}), () => controller.setSetting(admin, key, 'stuck_job_minutes', { value: 20 }),
  ]) await rejects(fn, 'Idempotency-Key tidak valid.');
  assert.equal(calls.length, 0);
});

test('bad bodies are 400 before the database is called', async () => {
  const { controller, calls } = setup();
  const plan = (x) => () => controller.createPlan(admin, KEY, { ...PLAN, ...x });
  for (const code of ['basic', 'A', 'X'.repeat(31), 'A-B', undefined]) await rejects(plan({ code }), 'Kode paket tidak valid.');
  for (const name of ['', '  ', 'x'.repeat(101), 'a\u0000b', 5]) await rejects(plan({ name }), 'Nama tidak valid.');
  for (const noteQuota of [0, -1, 1.5, '1.5', 2147483648, null, 'abc']) await rejects(plan({ noteQuota }), 'Kuota tidak valid.');
  for (const aiReportQuota of [-1, 0.5, 2147483648]) await rejects(plan({ aiReportQuota }), 'Kuota tidak valid.');
  for (const monthlyPrice of [-1, '-1', '1.234', 'abc', '', 1e21, '1'.repeat(17), null]) await rejects(plan({ monthlyPrice }), 'Harga tidak valid.');
  await rejects(plan({ reason: 'x'.repeat(1001) }), 'Alasan tidak valid.');
  await rejects(plan({ reason: 'a\u0000' }), 'Alasan tidak valid.');
  await rejects(() => controller.updatePlan(admin, KEY, ID, { ...PLAN, isActive: 'yes' }), 'Status tidak valid.');
  await rejects(() => controller.updatePlan(admin, KEY, 'x', { ...PLAN, isActive: true }), 'ID tidak valid.');
  const s = (x) => () => controller.subscribe(admin, KEY, ID, { ...sub, ...x });
  for (const status of ['ENDED', 'active', undefined]) await rejects(s({ status }), 'Status tidak valid.');
  for (const startsOn of ['2026-02-30', '2026-12-1', undefined, '0001-01-01']) await rejects(s({ startsOn }), 'Tanggal tidak valid.');
  await rejects(s({ endsOn: '2026-11-30' }), 'Tanggal tidak valid.');
  await rejects(s({ planId: 'x' }), 'ID tidak valid.');
  const i = (x) => () => controller.createInvoice(admin, KEY, { factoryId: ID, period: '2026-12', amount: '10', ...x });
  await rejects(i({ period: '2026-13' }), 'Bulan tidak valid.');
  await rejects(i({ period: undefined }), 'Bulan tidak valid.');
  await rejects(i({ amount: '-5' }), 'Harga tidak valid.');
  await rejects(i({ note: 'x'.repeat(1001) }), 'Catatan tidak valid.');
  const u = (x) => () => controller.updateInvoice(admin, KEY, ID, x);
  await rejects(u({ status: 'FOO' }), 'Status tidak valid.');
  await rejects(u({ amount: 'x' }), 'Harga tidak valid.');
  await rejects(u({ paidAt: 'kemarin' }), 'Tanggal tidak valid.');
  for (const value of ['5', 1.5, null, undefined, 1e400]) await rejects(() => controller.setSetting(admin, KEY, 'stuck_job_minutes', { value }), 'Nilai pengaturan tidak valid.');
  await rejects(() => controller.setSetting(admin, KEY, 'x\u0000', { value: 5 }), 'Nilai pengaturan tidak valid.');
  assert.equal(calls.length, 0);
});

test('valid bodies reach the repository with normalized values and map responses', async () => {
  const { controller, calls } = setup();
  assert.deepEqual(await controller.createPlan(admin, KEY, { ...PLAN, reason: ' baru ' }), { id: ID, code: 'BASIC' });
  assert.deepEqual(calls[0][1].slice(3), [null, { code: 'BASIC', name: 'Dasar', noteQuota: 100, aiReportQuota: 5, monthlyPrice: '1000.5', overageNotePrice: '500', isActive: true }, 'baru']);
  assert.deepEqual(await controller.subscribe(admin, KEY, ID, { ...sub, endsOn: '2026-12-31' }), { ok: true });
  assert.deepEqual(calls[1][1].slice(3), [ID, ID, 'ACTIVE', '2026-12-01', '2026-12-31', null]);
  assert.deepEqual(await controller.createInvoice(admin, KEY, { factoryId: ID, period: '2026-12', amount: '1,5', note: ' x ' }), { invoiceId: ID, number: 'SN-202612-00001' });
  assert.deepEqual(calls[2][1].slice(3), [ID, '2026-12-01', '1.5', 'x', null]);
  assert.deepEqual(await controller.updateInvoice(admin, KEY, ID, { status: 'ISSUED', paidAt: '2026-12-05' }), { status: 'ISSUED', changed: true });
  assert.equal(calls[3][1][7], '2026-12-04T17:00:00.000Z');
  assert.deepEqual(await controller.setSetting(admin, KEY, 'stuck_job_minutes', { value: 20 }), { key: 'stuck_job_minutes', value: 20, changed: true });
});
