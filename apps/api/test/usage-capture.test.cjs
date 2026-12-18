const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { UsageCaptureService, quotaMonths } = require('../dist/platform/usage-capture.service');

function fakeDb({ fail, empty, calls = [], failEvaluate, since = new Date() } = {}) {
  return { transaction: async (work) => work({ query: async (text, values) => {
    calls.push({ text, values });
    if (fail) throw fail;
    if (failEvaluate && /platform_quota_evaluate/.test(text)) throw failEvaluate;
    if (/usage_events/.test(text)) return { rows: [{ since: empty ? null : since }] };
    return { rows: [{ n: 3 }] };
  } }) };
}

test('tick swallows database failures and logs their code and message', async () => {
  const failure = Object.assign(new Error('relation "sobatnira.usage_events" does not exist'), { code: '42P01' });
  const service = new UsageCaptureService(fakeDb({ fail: failure }));
  const warnings = [];
  service.logger.warn = (entry) => warnings.push(entry);
  assert.equal(await service.tick(), null);
  assert.deepEqual(warnings, [{ event: 'usage_capture_failed', code: '42P01', message: failure.message }]);
});

test('tick backfills when usage_events is empty and otherwise sweeps from two days before the last event', async () => {
  const calls = [];
  const service = new UsageCaptureService(fakeDb({ empty: true, calls }));
  assert.deepEqual(await service.tick(), { captured: 3, rolledUp: 3 });
  assert.equal(calls.find((c) => /platform_usage_capture/.test(c.text)).values[0], null);
  assert.equal(calls.find((c) => /platform_usage_rollup/.test(c.text)).values[0], null);
  const probe = calls.find((c) => /usage_events/.test(c.text)).text;
  assert.match(probe, /max\(created_at\) - interval '2 days'/);
  assert.match(probe, /FROM sobatnira\.usage_events/);
  assert.doesNotMatch(probe, /now\(\)/);
  const filled = [];
  await new UsageCaptureService(fakeDb({ calls: filled })).tick();
  const since = filled.find((c) => /platform_usage_capture/.test(c.text)).values[0];
  assert.ok(since instanceof Date);
  assert.equal(filled.find((c) => /platform_usage_rollup/.test(c.text)).values[0], since);
});

test('onModuleInit stays idle unless enabled', async () => {
  delete process.env.USAGE_CAPTURE_ENABLED;
  const service = new UsageCaptureService(fakeDb());
  service.onModuleInit();
  assert.equal(service.timer, undefined);
});

test('intake and review paths never touch usage_events', () => {
  for (const file of ['src/documents/intake.ts', 'src/documents/review.ts', 'src/documents/processing.ts']) {
    assert.doesNotMatch(readFileSync(path.join(__dirname, '..', file), 'utf8'), /usage_events/);
  }
});

test('tick evaluates quota for every month from since to the current Jakarta month, and only the current month on backfill', async () => {
  const evaluated = (calls) => calls.filter((c) => /platform_quota_evaluate/.test(c.text)).map((c) => c.values[0]);
  const calls = [];
  const since = new Date(Date.now() - 70 * 86_400_000);
  await new UsageCaptureService(fakeDb({ calls, since })).tick();
  const months = evaluated(calls);
  assert.deepEqual(months, quotaMonths(since));
  assert.ok(months.length >= 3 && months.every((m) => /^\d{4}-\d{2}-01$/.test(m)));
  const backfill = [];
  await new UsageCaptureService(fakeDb({ calls: backfill, empty: true })).tick();
  assert.deepEqual(evaluated(backfill), quotaMonths(null));
  assert.equal(evaluated(backfill).length, 1);
  // Jakarta is UTC+7: 18:00 UTC on 30 Nov is already 1 Dec there.
  assert.deepEqual(quotaMonths(new Date('2026-11-30T18:00:00Z'), new Date('2026-12-02T00:00:00Z')), ['2026-12-01']);
  assert.deepEqual(quotaMonths(new Date('2026-11-30T16:00:00Z'), new Date('2026-12-02T00:00:00Z')), ['2026-11-01', '2026-12-01']);
});

test('a failing quota evaluation is logged as usage_capture_failed and does not undo capture', async () => {
  const failure = Object.assign(new Error('boom'), { code: '40001' });
  const calls = [];
  const service = new UsageCaptureService(fakeDb({ calls, failEvaluate: failure }));
  const warnings = [];
  service.logger.warn = (entry) => warnings.push(entry);
  assert.deepEqual(await service.tick(), { captured: 3, rolledUp: 3 });
  assert.deepEqual(warnings, [{ event: 'usage_capture_failed', code: '40001', message: 'boom' }]);
});
