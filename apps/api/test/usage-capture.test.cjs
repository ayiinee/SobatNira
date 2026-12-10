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

test('tick swallows database failures', async () => {
  const service = new UsageCaptureService(fakeDb({ fail: new Error('relation "sobatnira.usage_events" does not exist') }));
  assert.equal(await service.tick(), null);
});

test('tick backfills when usage_events is empty and sweeps two days otherwise', async () => {
  const calls = [];
  const service = new UsageCaptureService(fakeDb({ empty: true, calls }));
  assert.deepEqual(await service.tick(), { captured: 3, rolledUp: 3 });
  assert.equal(calls.find((c) => /platform_usage_capture/.test(c.text)).values[0], null);
  assert.equal(calls.find((c) => /platform_usage_rollup/.test(c.text)).values[0], null);
  const probe = calls.find((c) => /usage_events/.test(c.text)).text;
  assert.match(probe, /NOT EXISTS \(SELECT 1 FROM sobatnira\.usage_events\)/);
  assert.match(probe, /now\(\) - interval '2 days'/);
  const filled = [];
  await new UsageCaptureService(fakeDb({ calls: filled })).tick();
  assert.ok(filled.find((c) => /platform_usage_capture/.test(c.text)).values[0] instanceof Date);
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
