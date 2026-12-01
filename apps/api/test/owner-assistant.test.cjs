const A = require('node:assert/strict');
const test = require('node:test');
const { OwnerAssistant, gradeChanges, idNumber, route } = require('../dist/production/assistant');
const { percentChange, subtractDecimals } = require('../dist/production/decimal');

const period = { from: '2026-11-23T17:00:00.000Z', before: '2026-11-30T17:00:00.000Z' };
const owner = { userId: 'u', tenantId: 't', factoryId: 'f', role: 'owner' };

function assistant(responses) {
  const calls = [];
  const capabilities = { query: async (_access, body) => {
    calls.push(body);
    const result = responses[body.operation];
    if (!result) throw new Error(`unexpected ${body.operation}`);
    return { data_status: 'complete', limitations: [], missing_relations: [], sources: [{ lotId: 'L' }],
      correlation_id: body.correlation_id, ...result };
  } };
  return { calls, assistant: new OwnerAssistant(capabilities) };
}

test('decimal helpers keep exact strings, signs and an undefined percent for a zero base', () => {
  A.equal(subtractDecimals('1248', '1120'), '128');
  A.equal(subtractDecimals('1120', '1248.5'), '-128.5');
  A.equal(subtractDecimals('5', '5'), '0');
  A.equal(percentChange('128', '1120'), '11,4');
  A.equal(percentChange('-22', '22'), '-100,0');
  A.equal(percentChange('10', '0'), undefined);
  A.equal(idNumber('1248.505'), '1.248,51');
  A.equal(idNumber('-0.004'), '0');
  A.equal(idNumber('40000'), '40.000');
});

test('grade changes rank by absolute size and treat a grade absent in a period as 0 kg there', () => {
  const rows = gradeChanges([{ code: 'AP', weightKg: '600' }, { code: 'BP', weightKg: '520' }],
    [{ code: 'AP', weightKg: '750' }, { code: 'BP', weightKg: '498' }, { code: 'C', weightKg: '0.5' }]);
  A.deepEqual(rows.map(r => [r.code, r.delta]), [['AP', '150'], ['BP', '-22'], ['C', '0.5']]);
});

test('rules route Indonesian questions per page and leave the rest to the classifier', () => {
  A.equal(route('analysis', 'Apa yang berubah minggu ini?'), 'WHAT_CHANGED');
  A.equal(route('analysis', 'Grade mana yang naik paling banyak?'), 'GRADE_CHANGE');
  A.equal(route('nota', 'Kenapa nota ini tertahan?'), 'WHY_HELD');
  A.equal(route('trace', 'Kloter mana yang menyumbang terbesar?'), 'CONTRIBUTORS');
  A.equal(route('report', 'Ringkas untuk rapat besok'), 'MEETING_SUMMARY');
  A.equal(route('report', 'Cuaca hari ini?'), 'UNKNOWN');
  // Words like "translate" must not trigger "late"-style substring matches.
  A.equal(route('trace', 'translasi'), 'UNKNOWN');
});

test('"Apa yang berubah?" compares with the previous equal period and builds numbers in code', async () => {
  const { assistant: a, calls } = assistant({ compare_production_periods: { result: {
    first: { totals: { finalSugarKg: '1120' }, grades: [{ code: 'AP', weightKg: '600' }, { code: 'BP', weightKg: '520' }] },
    second: { totals: { finalSugarKg: '1248' }, grades: [{ code: 'AP', weightKg: '750' }, { code: 'BP', weightKg: '498' }] } } } });
  const reply = await a.ask(owner, { page: 'analysis', preset: 'what_changed', context: { period } });
  A.equal(reply.status, 'ok');
  A.equal(reply.routed, 'preset');
  A.deepEqual(calls[0].arguments.first, { from: '2026-11-16T17:00:00.000Z', before: period.from });
  A.match(reply.answer, /1\.248 kg .* 1\.120 kg .*\+128 kg \(\+11,4%\)/);
  A.match(reply.answer, /grade AP: \+150 kg/);
  A.deepEqual(reply.actions.map(x => x.type), ['compare_periods', 'filter_grade', 'show_source']);
  A.ok(reply.limitations.some(l => /penyebab/.test(l)));
});

test('a zero comparison base says the percentage is unavailable instead of inventing one', async () => {
  const { assistant: a } = assistant({ compare_production_periods: { result: {
    first: { totals: { finalSugarKg: '0' }, grades: [] }, second: { totals: { finalSugarKg: '30' }, grades: [{ code: 'A', weightKg: '30' }] } } } });
  const reply = await a.ask(owner, { page: 'analysis', preset: 'what_changed', context: { period } });
  A.match(reply.answer, /persentase tidak tersedia/);
});

test('ambiguous or unsupported requests never reach a capability', async () => {
  const { assistant: a, calls } = assistant({});
  const clarify = await a.ask(owner, { page: 'trace', preset: 'biggest_contributor', context: { period } });
  A.equal(clarify.status, 'clarify');
  const unknown = await a.ask(owner, { page: 'report', question: 'Cuaca hari ini?', context: { period } });
  A.ok(['fallback', 'unsupported'].includes(unknown.status));
  A.ok(unknown.suggestions.length);
  A.equal(calls.length, 0);
  await A.rejects(a.ask(owner, { page: 'analysis', preset: 'meeting_summary', context: { period } }), /preset/);
  await A.rejects(a.ask(owner, { page: 'admin', preset: 'what_changed', context: { period } }), /page/);
  await A.rejects(a.ask(owner, { page: 'trace', preset: 'biggest_contributor', context: { period, selection: { batchId: 'x' } } }), /UUID/);
  await A.rejects(a.ask(owner, { page: 'analysis', preset: 'what_changed', context: { period, sql: 'drop' } }), /tidak didukung/);
});

test('batch contributions rank origins by consumed litres and name the basis', async () => {
  const batchId = '11111111-1111-4111-8111-111111111111', lotA = '22222222-2222-4222-8222-222222222222';
  const { assistant: a } = assistant({
    get_material_contributions: { result: { items: [
      { originLotId: lotA, quantityMl: '40000' }, { originLotId: '33333333-3333-4333-8333-333333333333', quantityMl: '10000' }] } },
    get_lot_traceability: { result: { code: 'MJT-A' } } });
  const reply = await a.ask(owner, { page: 'trace', preset: 'biggest_contributor', context: { period, selection: { batchId } } });
  A.match(reply.answer, /2 kloter, total 50 L/);
  A.match(reply.answer, /kloter MJT-A, 40 L \(80,0% dari nira batch\)/);
  A.match(reply.answer, /liter nira .* bukan kg gula/);
  A.deepEqual(reply.actions[0], { type: 'highlight_lot', args: { lotId: lotA }, label: 'Sorot kloter MJT-A' });
});

test('the shared OpenRouter classifier only maps to an intent of the page', async () => {
  const saved = { ...process.env };
  Object.assign(process.env, { OPENROUTER_API_KEY: 'synthetic', OPENROUTER_AGENT_MODEL: 'google/gemini-3.5-flash-lite',
    OPENROUTER_ALLOWED_PROVIDERS: 'google-vertex/global' });
  const originalFetch = global.fetch;
  global.fetch = async () => Response.json({ choices: [{ message: { tool_calls: [{ type: 'function',
    function: { name: 'select_owner_agent_view', arguments: JSON.stringify({ intent: 'MEETING_SUMMARY' }) } }] } }] });
  try {
    const { assistant: a, calls } = assistant({ get_report_snapshot: { result: { totals: { lotCount: 2, batchCount: 3,
      finalSugarKg: '90', caneNetKg: '1250', productionValueRupiah: '1800000', productionMarginRupiah: '200000' },
    grades: [{ code: 'A', weightKg: '60' }, { code: 'B', weightKg: '30' }] } } });
    const reply = await a.ask(owner, { page: 'report', question: 'tolong bikinkan poin buat dibahas besok', context: { period } });
    A.equal(reply.routed, 'model');
    A.equal(calls[0].operation, 'get_report_snapshot');
    A.match(reply.answer, /Grade terbanyak A: 60 kg/);
  } finally {
    global.fetch = originalFetch;
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});
