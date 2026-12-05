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

test('insight questions become one metric by one dimension and answers carry a drawable chart', async () => {
  const { routeInsight, answerInsight, INSIGHT_INTENTS } = require('../dist/production/assistant-insight');
  A.equal(routeInsight('Pemasok mana rendemen paling tinggi?'), 'RENDEMEN__SUPPLIER');
  A.equal(routeInsight('apakah jeda giling menurunkan rendemen'), 'RENDEMEN__WAIT');
  A.equal(routeInsight('berapa lama tebu menunggu per pemasok'), 'WAIT__SUPPLIER');
  A.equal(routeInsight('chef mana paling bagus'), 'TOP_GRADE__CHEF');
  A.equal(routeInsight('rendemen per wajan'), 'TOP_GRADE__WOK');
  A.equal(routeInsight('tren margin harian'), 'MARGIN__DAY');
  A.equal(routeInsight('kenapa margin turun'), 'WHY_CHANGE');
  A.equal(routeInsight('cuaca besok'), 'UNKNOWN');
  A.ok(INSIGHT_INTENTS.every(intent => typeof intent === 'string') && INSIGHT_INTENTS.includes('SUGAR__SHIFT'));
  const group = (key, label, rendemen, lots) => ({ key, label, lots, batches: lots * 3, rendemen, evidence: [key] });
  const report = { period: { label: '23 Nov – 30 Nov' }, data_status: 'complete',
    kpis: { current: { lots: 5, rendemen: 6.4, topGradeShare: 40, waitHours: 5 }, previous: { lots: 4 } },
    briefing: ['5 kloter.'], coverage: { chef: 60, shift: 100 },
    findings: [{ id: 'rendemen_change', title: 'Rendemen turun 0,6 poin', detail: 'A.', impactRupiah: 900000, tone: 'attention',
      evidence: [], action: { type: 'pola', dimension: 'supplier', metric: 'rendemen' } },
    { id: 'supplier_gap:s', title: 'Tebu Slamet menghasilkan gula lebih sedikit', detail: 'B.', impactRupiah: 500000,
      tone: 'attention', evidence: [], action: { type: 'pola', dimension: 'supplier', metric: 'rendemen' } }],
    breakdowns: { supplier: [group('a', 'Sugeng', 7.1, 3), group('b', 'Slamet', 5.8, 2), group('none', 'Tanpa data', 1, 1)],
      chef: [{ key: 'budi', label: 'Budi', lots: 2, batches: 6, topGradeShare: 55, evidence: [] }] },
    trend: [{ day: '2026-11-24', rendemen: 6.1, marginRupiah: 1, sugarKg: 1 }, { day: '2026-11-25', rendemen: 6.8, marginRupiah: 2, sugarKg: 2 }] };
  const bars = answerInsight('RENDEMEN__SUPPLIER', report);
  A.deepEqual(bars.chart.points.map(p => p.label), ['Sugeng', 'Slamet']);
  A.equal(bars.chart.average, 6.4);
  A.match(bars.lines[0], /^Tertinggi: Sugeng, 7,10% \(3 kloter\)\. Terendah: Slamet, 5,80% \(2 kloter\)\.$/);
  A.deepEqual(bars.actions[0], { type: 'open_pola', args: { dimension: 'supplier', metric: 'rendemen' }, label: 'Buka di Pola' });
  A.match(answerInsight('TOP_GRADE__CHEF', report).limits.join(' '), /60% batch yang mencatat chef/);
  const why = answerInsight('WHY_CHANGE', report);
  A.match(why.lines[0], /^Rendemen turun 0,6 poin\. A\.$/);
  A.match(why.lines[2], /Slamet/);
  A.equal(answerInsight('BRIEFING', report).chart.kind, 'line');
  A.ok(answerInsight('RENDEMEN__SUPPLIER', { ...report, kpis: { current: { lots: 0 } } }).noData);

  const insights = { report: async (_access, query) => { A.equal(query.from, period.from); return report; } };
  const ask = new OwnerAssistant({ query: async () => { throw new Error('capabilities are not used'); } }, insights);
  const reply = await ask.ask(owner, { page: 'insight', question: 'pemasok mana rendemennya tertinggi', context: { period } });
  A.equal(reply.intent, 'RENDEMEN__SUPPLIER');
  A.equal(reply.routed, 'rules');
  A.equal(reply.chart.kind, 'bars');
  A.ok(reply.suggestions.some(s => s.preset === 'briefing'));
});
