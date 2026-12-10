const test = require('node:test');
const assert = require('node:assert/strict');
const m = require('../dist/production/insights-metrics');

// Lot helper: rendemen = sugar / cane; grades A (Rp20.000) and B (Rp15.000).
let n = 0;
function lot({ supplier = 'Sugeng', cane = 1000, sugar = 70, brix = 17, waitHours = 4, margin = 300_000, caneType = 'BL',
  day = '2026-11-10', chef = 'Budi', wok = 1, gradeA = .6, batches = 3 } = {}) {
  const id = `lot-${++n}`;
  const receivedAt = `${day}T01:00:00Z`;
  const perBatch = sugar === null ? 0 : sugar / batches;
  return { id, code: `K-${n}`, supplierId: `s-${supplier}`, supplier, caneType, brix, receivedAt,
    milledAt: waitHours === null ? null : new Date(Date.parse(receivedAt) + waitHours * 3_600_000).toISOString(),
    caneKg: cane, juiceLiters: cane * .7, sugarKg: sugar, valueRupiah: sugar === null ? null : sugar * 18_000,
    costRupiah: sugar === null ? null : sugar * 18_000 - margin, marginRupiah: sugar === null ? null : margin,
    caneCostRupiah: sugar === null ? null : cane * 700, closed: sugar !== null,
    batches: sugar === null ? [] : Array.from({ length: batches }, (_, i) => ({ id: `${id}-b${i}`, code: `B${i}`, lotId: id,
      wok: wok + (i % 2), occurredAt: receivedAt, weightKg: perBatch, chef, shift: 'A',
      grades: [{ code: 'A', weightKg: perBatch * gradeA, pricePerKg: 20_000 },
        { code: 'B', weightKg: perBatch * (1 - gradeA), pricePerKg: 15_000 }] })) };
}

test('kpis use finished lots only and rank grades by price', () => {
  const k = m.kpis([lot({ cane: 1000, sugar: 70 }), lot({ cane: 1000, sugar: 90 }), lot({ cane: 500, sugar: null, waitHours: null })]);
  assert.equal(k.lots, 3);
  assert.equal(k.openLots, 1);
  assert.equal(k.caneKg, 2500);
  assert.equal(k.producedCaneKg, 2000);
  assert.equal(k.rendemen, 8);
  assert.equal(k.topGrade, 'A');
  assert.equal(Math.round(k.topGradeShare), 60);
  assert.equal(k.waitHours, 4);
  assert.equal(k.marginPerKgSugar, 600_000 / 160);
  const empty = m.kpis([]);
  assert.equal(empty.rendemen, null);
  assert.equal(empty.marginPerKgSugar, null);
});

test('breakdowns band brix and wait, keep batch dimensions at batch level and unknowns last', () => {
  const lots = [lot({ brix: 15.4 }), lot({ brix: 16.2 }), lot({ brix: null }), lot({ waitHours: 30 })];
  assert.deepEqual(m.breakdown(lots, 'brix').map(g => g.label), ['15–16 °Bx', '16–17 °Bx', '17–18 °Bx', 'Tanpa data']);
  assert.deepEqual(m.breakdown(lots, 'wait').map(g => g.label), ['Di bawah 6 jam', '24 jam atau lebih']);
  const woks = m.breakdown(lots.slice(0, 2), 'wok');
  assert.deepEqual(woks.map(g => [g.label, g.batches]), [['Wajan 1', 4], ['Wajan 2', 2]]);
  assert.equal(woks[0].rendemen, null);
  const chefs = m.breakdown([lot({ chef: null }), lot({ chef: 'Indra' })], 'chef');
  assert.deepEqual(chefs.map(g => g.label), ['Indra', 'Tanpa data']);
});

test('findings rank rupiah impact and need two lots per group', () => {
  const previous = [lot({ sugar: 80 }), lot({ sugar: 80, supplier: 'Slamet' }), lot({ sugar: 80, supplier: 'Darto' })];
  const current = [
    lot({ sugar: 80, brix: 18 }), lot({ sugar: 82, brix: 18.5 }),
    lot({ supplier: 'Slamet', sugar: 55, brix: 15.2, margin: -120_000 }), lot({ supplier: 'Slamet', sugar: 58, brix: 15.6 }),
    lot({ supplier: 'Darto', sugar: 40, brix: 15 }),
  ];
  const found = m.findings(current, previous, [{ metric: 'rendemen', value: 8 }]);
  const kinds = found.map(f => f.id);
  assert.ok(kinds.includes('rendemen_change'));
  assert.ok(kinds.includes('supplier_gap:s-Slamet'));
  assert.ok(!kinds.includes('supplier_gap:s-Darto'), 'one lot is not a pattern');
  assert.ok(kinds.includes('brix_threshold'));
  assert.ok(kinds.includes('loss_lots'));
  assert.ok(kinds.includes('target:rendemen'));
  assert.deepEqual(found.map(f => f.impactRupiah), [...found.map(f => f.impactRupiah)].sort((a, b) => b - a));
  const change = found.find(f => f.id === 'rendemen_change');
  assert.equal(change.tone, 'attention');
  assert.match(change.detail, /Darto|Slamet/);
  const loss = found.find(f => f.id === 'loss_lots');
  assert.equal(loss.impactRupiah, 120_000);
  assert.equal(loss.action.type, 'lot');
});

test('chef gaps need three batches each and a 15 point gap', () => {
  const lots = [lot({ chef: 'Budi', gradeA: .8 }), lot({ chef: 'Indra', gradeA: .3 })];
  const gap = m.findings(lots, []).find(f => f.id === 'batch_gap:chef');
  assert.match(gap.title, /Indra/);
  assert.ok(gap.impactRupiah > 0);
  assert.equal(m.findings([lot({ chef: 'Budi', batches: 2, gradeA: .8 }), lot({ chef: 'Indra', batches: 2, gradeA: .3 })], [])
    .find(f => f.id === 'batch_gap:chef'), undefined);
});

test('briefing names figures and the comparison, and invites action when empty', () => {
  const current = [lot({ sugar: 70 }), lot({ sugar: 70 })];
  const lines = m.briefing(current, [lot({ sugar: 80 })], m.findings(current, [lot({ sugar: 80 })]), '7 hari terakhir');
  assert.match(lines[0], /2 kloter, 2\.000 kg tebu menjadi 140 kg gula\. Rendemen 7,00%, turun 1,0 poin/);
  assert.match(lines[1], /^Margin Rp600\.000, atau Rp4\.286 per kg gula\.$/);
  assert.match(lines[2], /^Paling berpengaruh: rendemen turun 1,0 poin, sekitar Rp/);
  assert.match(m.briefing([], [], [], '7 hari terakhir')[0], /Belum ada kloter/);
});

test('trend groups by factory day and simulation inputs carry weighted grade prices', () => {
  const lots = [lot({ day: '2026-11-10' }), lot({ day: '2026-11-11' }), lot({ day: '2026-11-11', sugar: 90 })];
  assert.deepEqual(m.trend(lots).map(t => [t.day, t.lots]), [['2026-11-10', 1], ['2026-11-11', 2]]);
  const sim = m.simulationInputs(lots, 7);
  assert.deepEqual(sim.grades.map(g => g.code), ['A', 'B']);
  assert.equal(sim.grades[0].pricePerKg, 20_000);
  assert.equal(sim.caneCostRupiah, 2_100_000);
  assert.equal(m.rupiah(1_250_000), 'Rp1,3 juta');
  assert.equal(m.rupiah(-4500), '−Rp4.500');
});

test('insight report is owner-only, bounds the period and assembles every section from one fact read per period', async () => {
  const { Insights, toFact } = require('../dist/production/insights');
  const calc = (sugar, margin) => ({ finalSugarKg: String(sugar), productionValueRupiah: String(sugar * 18000),
    totalCostRupiah: String(sugar * 18000 - margin), productionMarginRupiah: String(margin), costs: { caneRupiah: '700000' } });
  const row = (id, supplier, sugar, received) => ({ id, code: id, supplierId: supplier, supplier, caneType: 'BL', brix: '16.5',
    receivedAt: received, milledAt: received, caneKg: '1000', juiceLiters: '700', closed: true,
    calculation: sugar === null ? null : calc(sugar, 200000),
    batches: sugar === null ? [] : [{ id: id + '-b', code: 'B1', lotId: id, wok: 1, occurredAt: received, weightKg: String(sugar),
      chef: 'Budi', shift: 'A', grades: [{ code: 'A', weightKg: String(sugar), pricePerKg: '18000' }] }] });
  const calls = [];
  const db = { query: async (sql, args) => {
    calls.push(args);
    if (/owner_targets/.test(sql)) return { rows: [{ metric: 'rendemen', value: '8' }] };
    return { rows: args[4] === '2026-11-10T00:00:00.000Z'
      ? [row('K-1', 'Sugeng', 70, '2026-11-11T01:00:00Z'), row('K-2', 'Slamet', null, '2026-11-12T01:00:00Z')]
      : [row('K-0', 'Sugeng', 80, '2026-11-05T01:00:00Z')] };
  } };
  const insights = new Insights(db);
  const owner = { role: 'owner', userId: 'u', tenantId: 't', factoryId: 'f' };
  await assert.rejects(insights.report({ ...owner, role: 'admin' }, {}, db), /owner/);
  await assert.rejects(insights.report(owner, { from: '2026-01-01T00:00:00Z', before: '2027-02-01T00:00:00Z' }, db), /366/);
  const report = await insights.report(owner, { from: '2026-11-10T00:00:00Z', before: '2026-11-17T00:00:00Z' }, db);
  assert.equal(report.previous.from, '2026-11-03T00:00:00.000Z');
  assert.equal(report.kpis.current.rendemen.toFixed(6), '7.000000');
  assert.equal(report.kpis.previous.rendemen, 8);
  assert.equal(report.data_status, 'partial');
  assert.deepEqual(Object.keys(report.breakdowns).sort(), ['brix', 'caneType', 'chef', 'shift', 'supplier', 'wait', 'weekday', 'wok']);
  assert.deepEqual(report.targets.map(t => [t.metric, t.met, t.targetText]), [['rendemen', false, '8,0%']]);
  assert.ok(report.findings.some(f => f.id === 'target:rendemen'));
  assert.equal(report.coverage.chef, 100);
  assert.match(report.briefing[0], /^2 kloter, 1\.000 kg tebu menjadi 70 kg gula/);
  assert.equal(report.lots.length, 2);
  assert.equal(toFact(row('x', 's', null, '2026-11-11T01:00:00Z')).sugarKg, null);
});

test('disabled production cache preserves the original read path without requiring reporting grants', async () => {
  const {Insights}=require('../dist/production/insights');
  let queries=0;
  const db={query:async()=>{queries++;return {rows:[]};},readOnlyTransaction:()=>{throw Error('disabled cache must not change pool');}};
  const cache={productionEnabled:false,production:()=>{throw Error('disabled cache');}};
  const report=await new Insights(db,cache).report({role:'owner'},
    {from:'2026-11-01T00:00:00Z',before:'2026-11-02T00:00:00Z'});
  assert.equal(report.data_status,'no_data');assert.equal(queries,3);
});
