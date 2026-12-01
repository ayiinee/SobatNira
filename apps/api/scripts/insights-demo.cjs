// Builds the offline Agents insight dataset from the real insight code over synthetic lots.
// Run from apps/api after npm run build: node scripts/insights-demo.cjs
const { writeFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { Insights } = require('../dist/production/insights');
const { answerInsight, INSIGHT_INTENTS } = require('../dist/production/assistant-insight');

// Deterministic pseudo-random numbers so the asset only changes when this script does.
let seed = 20261201;
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const pick = items => items[Math.floor(random() * items.length)];

const suppliers = [
  ['Sugeng', 18.4, 1.00], ['Slamet', 16.1, .92], ['Darto', 17.6, .99], ['Mulyanto', 17.1, .97],
  ['Masud', 18.0, 1.01], ['Warto', 15.6, .9], ['Hadi', 17.9, 1.0], ['Rini', 17.3, .98],
];
const chefs = [['Indra', .66], ['Yudi', .58], ['Eko', .38]];
const start = Date.parse('2026-11-01T00:00:00+07:00');
const rows = [];
let n = 0;
for (let day = 0; day < 30; day++) {
  for (let k = 0; k < 2 + (day % 3 === 0 ? 1 : 0); k++) {
    const [name, baseBrix, quality] = pick(suppliers);
    const brix = Math.round((baseBrix + (random() - .5) * 1.6) * 10) / 10;
    const cane = Math.round(1000 + random() * 1100);
    const received = new Date(start + day * 86_400_000 + (6 + k * 3) * 3_600_000);
    const waitHours = random() < .25 ? 14 + random() * 16 : 2 + random() * 8;
    // Rendemen follows brix and suffers when cane waits; the later days dip a little.
    const rendemen = (4.4 + (brix - 15) * .62) * quality * (waitHours > 12 ? .9 : 1) * (day > 19 ? .86 : 1);
    const sugar = Math.round(cane * rendemen / 100);
    const batchCount = Math.max(2, Math.round(sugar / 26));
    const code = `MJT-${String(received.getUTCDate()).padStart(2, '0')}1126-${k + 1}A`;
    const id = `demo-lot-${++n}`;
    let value = 0;
    const batches = Array.from({ length: batchCount }, (_, i) => {
      const [chef, topShare] = pick(chefs);
      const weight = Math.round(sugar / batchCount * 10) / 10;
      const top = Math.round(weight * Math.min(.95, Math.max(.05, topShare + (random() - .5) * .2)) * 10) / 10;
      value += top * 20000 + (weight - top) * 16000;
      return { id: `${id}-b${i}`, code: `${code}-B${i + 1}`, lotId: id, wok: 1 + (i % 3),
        occurredAt: new Date(received.getTime() + (waitHours + 2 + i) * 3_600_000).toISOString(), weightKg: String(weight),
        chef, shift: i % 2 ? 'Siang' : 'Pagi',
        grades: [{ code: 'A', weightKg: String(top), pricePerKg: '20000' },
          { code: 'B', weightKg: String(Math.round((weight - top) * 10) / 10), pricePerKg: '16000' }] };
    });
    const caneCost = cane * 640, other = Math.round(sugar * 2600);
    const open = day >= 28 && k === 0;
    rows.push({ id, code, supplierId: `demo-${name}`, supplier: name, caneType: pick(['BL', 'PS862', 'PS864']),
      brix: String(brix), receivedAt: received.toISOString(),
      milledAt: new Date(received.getTime() + waitHours * 3_600_000).toISOString(),
      caneKg: String(cane), juiceLiters: String(Math.round(cane * .68)), closed: !open,
      calculation: open ? null : { finalSugarKg: String(sugar), productionValueRupiah: String(Math.round(value)),
        totalCostRupiah: String(caneCost + other), productionMarginRupiah: String(Math.round(value) - caneCost - other),
        costs: { caneRupiah: String(caneCost) } },
      batches: open ? [] : batches });
  }
}

const split = Date.parse('2026-11-16T00:00:00+07:00');
const db = { query: async (sql, args) => {
  if (/owner_targets/.test(sql)) return { rows: [{ metric: 'rendemen', value: '6' }, { metric: 'top_grade_share', value: '55' }] };
  const [from, before] = [Date.parse(args[4]), Date.parse(args[5])];
  return { rows: rows.filter(row => Date.parse(row.receivedAt) >= from && Date.parse(row.receivedAt) < before) };
} };
(async () => {
  const report = await new Insights(db).report({ role: 'owner', userId: 'u', tenantId: 't', factoryId: 'f' },
    { from: new Date(split).toISOString(), before: new Date(split + 15 * 86_400_000).toISOString() }, db);
  const answers = Object.fromEntries(INSIGHT_INTENTS.filter(intent => intent !== 'UNKNOWN')
    .map(intent => [intent, answerInsight(intent, report)]));
  const out = resolve(__dirname, '../../mobile/assets/sobatnira/agents/insights-demo.json');
  writeFileSync(out, JSON.stringify({ report, answers }) + '\n');
  console.log(`lots ${report.lots.length}, findings ${report.findings.map(f => f.id).join(', ')}`);
})();
