const assert = require('node:assert/strict');
const { test } = require('node:test');
const { modelFields, understand } = require('../dist/whatsapp/understand.js');

const CODE = 'SRY-091226-1A';
const now = new Date('2026-12-09T10:00:00+07:00'); // a Wednesday
const wib = (from, before) => ({ from: new Date(`${from}T00:00:00+07:00`).toISOString(), before: new Date(`${before}T00:00:00+07:00`).toISOString() });
const lastWeek = wib('2026-11-30', '2026-12-07'), thisMonth = wib('2026-12-01', '2027-01-01'), lastMonth = wib('2026-11-01', '2026-12-01');
const about = { code: CODE };
const table = [
  ['stok', undefined, { topic: 'STOCK' }],
  ['ASISTEN stok', undefined, { topic: 'STOCK' }],
  ['tebu yang belum digiling berapa', undefined, { topic: 'STOCK' }],
  ['posisi kloter sekarang', undefined, { topic: 'STOCK' }],
  ['kloter mana yang harus didahulukan?', undefined, { topic: 'STOCK' }],
  ['tolong cek stok', undefined, { topic: 'STOCK' }],
  ['sry 091226 1a sampai mana', undefined, { topic: 'LOT', code: CODE }],
  ['SRY-091226-1A', undefined, { topic: 'LOT', code: CODE }],
  ['kloter tbu-77 sudah selesai?', undefined, { topic: 'LOT', code: 'TBU-77' }],
  ['sudah sampai mana?', about, { topic: 'LOT', code: CODE }],
  ['lihat fotonya', about, { topic: 'PHOTO', code: CODE }],
  ['foto nota rej-161126-2b', about, { topic: 'PHOTO', code: 'REJ-161126-2B' }],
  ['TUGAS', undefined, { topic: 'TASKS' }],
  ['nota apa yang belum disahkan', undefined, { topic: 'TASKS' }],
  ['kok lama, biasanya berapa jam', about, { topic: 'LOT_COMPARE', metric: 'wait', code: CODE }],
  ['rendemennya dibanding biasanya gimana', about, { topic: 'LOT_COMPARE', metric: 'rendemen', code: CODE }],
  ['kok lama, biasanya berapa jam', { codes: [CODE, 'REJ-161126-2B'] }, { topic: 'LOT_COMPARE', metric: 'wait' }],
  ['pemasok mana rendemennya paling bagus', undefined, { topic: 'RENDEMEN__SUPPLIER' }],
  ['kenapa rendemen turun', undefined, { topic: 'WHY_CHANGE' }],
  ['bandingkan bulan ini dan bulan lalu', undefined, { topic: 'COMPARE', period: thisMonth, compare: lastMonth }],
  ['produksi minggu lalu', undefined, { topic: 'PRODUCTION', period: lastWeek }],
  ['kirim laporan minggu lalu excel', undefined, { topic: 'REPORT', format: 'xlsx', period: lastWeek }],
  ['laporan bulan ini', undefined, { topic: 'REPORT', format: 'pdf', period: thisMonth }],
  ['tolong cek', about, { topic: 'FORWARD', code: CODE, note: 'tolong cek' }],
  ['tolong cek kenapa lama', about, { topic: 'FORWARD', code: CODE, note: 'tolong cek kenapa lama' }],
  [`tolong dicek kok ${CODE} lama`, undefined, { topic: 'FORWARD', code: CODE, note: `tolong dicek kok ${CODE} lama` }],
  ['Tolong cek timbangannya ya', undefined, { topic: 'FORWARD', note: 'Tolong cek timbangannya ya' }],
  ['TERUSKAN cek timbangannya', undefined, { topic: 'FORWARD', note: 'cek timbangannya' }],
  ['teruskan ke admin: Cek hasil grade A', undefined, { topic: 'FORWARD', note: 'Cek hasil grade A' }],
  ['teruskan', about, { topic: 'FORWARD', code: CODE }],
  ['atur', undefined, { topic: 'SETTINGS' }],
  ['PABRIK', undefined, { topic: 'FACTORY' }],
  ['halo', undefined, { topic: 'HELP' }],
  ['bisa tanya apa saja?', undefined, { topic: 'HELP' }],
  ['margin per pemasok', { topic: 'RENDEMEN__SUPPLIER', period: lastMonth }, { topic: 'MARGIN__SUPPLIER', period: lastMonth }],
  ['kalau minggu lalu?', { topic: 'RENDEMEN__SUPPLIER', period: lastMonth }, { topic: 'RENDEMEN__SUPPLIER', period: lastWeek }],
  ['stok gula di gudang', undefined, { topic: 'UNKNOWN' }],
  ['siapa presiden', about, { topic: 'UNKNOWN' }],
];

for (const [text, context, expected] of table) {
  test(`${text}${context ? ' (in context)' : ''}`, async () => {
    assert.deepEqual(await understand(text, context, now), { ...expected, guessed: false });
  });
}

const config = { key: 'synthetic', model: 'openai/synthetic-1', providers: 'synthetic' };
const answer = args => ({ ok: true, json: async () => ({ choices: [{ message: { tool_calls: [{ type: 'function',
  function: { name: 'understand_question', arguments: JSON.stringify(args) } }] } }] }) });
async function model(request, extra = {}) {
  const { createModel } = require('../dist/whatsapp/understand.js');
  return createModel({ ...config, request, ...extra });
}

test('the model is asked only after the rules, without codes, phones or emails', async () => {
  const sent = [];
  const ask = await model(async (_url, options) => { sent.push(JSON.parse(options.body)); return answer({ topic: 'LOT', metric: 'NONE', period: 'LAST_WEEK' }); });
  assert.equal((await understand('stok', undefined, now, ask)).topic, 'STOCK');
  assert.equal(sent.length, 0);
  const result = await understand(`apakah ${CODE} aman, hubungi 081234567890 atau a@b.id`, { topic: 'STOCK' }, now, ask);
  // A code alone is a question about that kloter, so use one the rules leave open.
  assert.equal(result.topic, 'LOT');
  const open = await understand('yang barusan aman tidak, hubungi 081234567890 atau a@b.id', { topic: 'STOCK', code: CODE }, now, ask);
  assert.deepEqual(open, { topic: 'LOT', code: CODE, period: lastWeek, guessed: true });
  const [{ messages, tools }] = sent;
  assert.doesNotMatch(JSON.stringify(messages), /SRY|0812|a@b/);
  assert.match(messages[1].content, /STOCK/);
  assert.deepEqual(Object.keys(tools[0].function.parameters.properties), Object.keys(modelFields));
  assert.ok(Object.values(tools[0].function.parameters.properties).every(field => Array.isArray(field.enum)));
});

test('a code in an open question becomes [KLOTER]', async () => {
  let content;
  const ask = await model(async (_url, options) => { content = JSON.parse(options.body).messages[1].content; return answer({ topic: 'UNKNOWN', metric: 'NONE', period: 'NONE' }); });
  await understand('apakah dua kloter ini sama: MKM-161126-1A, REJ 161126 1A', undefined, now, ask);
  assert.match(content, /\[KLOTER\].*\[KLOTER\]/);
  assert.doesNotMatch(content, /MKM|REJ|161126/);
});

test('anything outside the choices, a timeout or no key is UNKNOWN', async () => {
  const question = 'yang barusan aman tidak';
  const refused = [async () => answer({ topic: 'DELETE_ALL', metric: 'NONE', period: 'NONE' }),
    async () => answer({ topic: 'STOCK' }), async () => answer({ topic: 'STOCK', metric: 'NONE', period: 'NONE', factory: 'x' }),
    async () => { throw Object.assign(new Error('late'), { name: 'TimeoutError' }); }, async () => ({ ok: false, status: 500 })];
  for (const request of refused) {
    assert.deepEqual(await understand(question, undefined, now, await model(request)), { topic: 'UNKNOWN', guessed: false });
  }
  assert.equal(await model(fetch, { key: undefined }), undefined);
  assert.equal(await model(fetch, { model: 'openrouter/auto' }), undefined);
  assert.deepEqual(await understand(question, undefined, now, async () => { throw new Error('broken'); }), { topic: 'UNKNOWN', guessed: false });
});

test('the model can ask for a comparison and a measure', async () => {
  const ask = await model(async () => answer({ topic: 'LOT_COMPARE', metric: 'TOP_GRADE', period: 'NONE' }));
  assert.deepEqual(await understand('mutunya oke ga', { code: CODE }, now, ask), { topic: 'LOT_COMPARE', metric: 'top_grade', code: CODE, guessed: true });
});
