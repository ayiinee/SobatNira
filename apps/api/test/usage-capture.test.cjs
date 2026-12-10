const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { UsageCaptureService } = require('../dist/platform/usage-capture.service');

function fakeDb({ fail, empty, calls = [] } = {}) {
  return { transaction: async (work) => work({ query: async (text, values) => {
    calls.push({ text, values });
    if (fail) throw fail;
    if (/usage_events/.test(text)) return { rows: [{ since: empty ? null : new Date() }] };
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
