const assert = require('node:assert/strict');
const { test } = require('node:test');
const { BadRequestException } = require('@nestjs/common');
const { MKM, makmur, rejo, rolesFixture } = require('./helpers/whatsapp-flow.cjs');
const { Answers, replyText } = require('../dist/whatsapp/answers.js');
const { answerInsight } = require('../dist/production/assistant-insight.js');

const now = new Date('2026-12-09T05:00:00Z');
const access = role => ({ userId: '11111111-1111-4111-8111-111111111111', factoryId: '22222222-2222-4222-8222-222222222222',
  tenantId: '33333333-3333-4333-8333-333333333333', tenantName: 'T', factoryName: 'P', role });
const group = (label, rendemen, lots = 4) => ({ key: label, label, lots, batches: 9, evidence: [], rendemen, waitHours: 3 });
const report = { period: { label: '9 Nov – 9 Des' }, kpis: { current: { lots: 8, rendemen: 7.1, waitHours: 3 }, previous: {} },
  briefing: ['Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam', 'Tujuh'], findings: [], coverage: {},
  breakdowns: { supplier: [group('Kebun *Makmur*', 7.8), group('Kebun Rejo', 6.4, 1)] }, trend: [] };
const empty = { ...report, kpis: { current: { lots: 0 }, previous: {} }, briefing: ['Belum ada kloter.'] };
function fake({ data = report, lot } = {}) {
  const calls = [];
  const spy = (name, value) => async (...args) => { calls.push([name, ...args]); if (value instanceof Error) throw value; return value; };
  return { calls, answers: new Answers({ read: spy('read'), lot: spy('lot', lot) }, { report: spy('report', data), facts: spy('facts', []) },
    { ask: spy('ask', { answer: 'Gula naik.\nGrade A naik.', limitations: ['Batasan.'] }) }) };
}

test('an insight answer is the one of the app, with its period', async () => {
  const { answers, calls } = fake();
  const reply = await answers.reply(access('owner'), { topic: 'RENDEMEN__SUPPLIER', guessed: false }, now);
  const app = answerInsight('RENDEMEN__SUPPLIER', report);
  assert.deepEqual(reply.lines, [...app.lines.map(line => line.replaceAll('*', '')), 'Periode: 30 hari terakhir.']);
  assert.deepEqual(reply.limits, app.limits);
  assert.deepEqual(reply.attachment, { kind: 'chart', chart: app.chart, title: 'Rendemen per pemasok', period: '30 hari terakhir' });
  assert.deepEqual(calls[0][2], { from: '2026-11-09T05:00:00.000Z', before: now.toISOString() });
});

test('a named period is kept for the next question', async () => {
  const period = { from: '2026-10-31T17:00:00.000Z', before: '2026-11-30T17:00:00.000Z' };
  const reply = await fake().answers.reply(access('owner'), { topic: 'RENDEMEN__SUPPLIER', period, guessed: false }, now);
  assert.equal(reply.lines.at(-1), 'Periode: 1 Nov – 30 Nov.');
  assert.deepEqual(reply.context.period, period);
  assert.ok(reply.choices.every(({ ask }) => JSON.stringify(ask.period) === JSON.stringify(period)));
});

test('no data names the empty period and a refused period is explained', async () => {
  const none = await fake({ data: empty }).answers.reply(access('owner'), { topic: 'BRIEFING', guessed: false }, now);
  assert.match(none.lines.join('\n'), /Belum ada kloter[\s\S]*30 hari terakhir/);
  assert.equal(none.attachment, undefined);
  const refused = await fake({ data: new BadRequestException('Periode maksimum 366 hari.') }).answers
    .reply(access('owner'), { topic: 'BRIEFING', guessed: false }, now);
  assert.deepEqual(refused.lines, ['Periode maksimum 366 hari.']);
  await assert.rejects(fake({ data: new Error('down') }).answers.reply(access('owner'), { topic: 'BRIEFING', guessed: false }, now), /down/);
});

test('an admin is refused owner topics before any data is read', async () => {
  const { answers, calls } = fake();
  for (const ask of [{ topic: 'MARGIN__SUPPLIER' }, { topic: 'PRODUCTION' }, { topic: 'COMPARE' }, { topic: 'REPORT' }, { topic: 'FORWARD' },
    { topic: 'LOT_COMPARE', metric: 'rendemen', code: MKM }, { topic: 'LOT_COMPARE', metric: 'top_grade', code: MKM }]) {
    const reply = await answers.reply(access('admin'), { ...ask, guessed: false }, now);
    assert.deepEqual(reply.lines, ['Pertanyaan ini hanya untuk owner.'], ask.topic);
  }
  assert.deepEqual(calls, []);
});

test('an unknown question offers three topics the role may use', async () => {
  for (const role of ['owner', 'admin']) {
    const { answers } = fake({ lot: undefined });
    for (const topic of ['UNKNOWN', 'HELP']) {
      const reply = await answers.reply(access(role), { topic, guessed: false }, now);
      assert.equal(reply.choices.length, 3);
      if (role === 'admin') assert.ok(reply.choices.every(({ ask }) => ['STOCK', 'TASKS', 'SETTINGS'].includes(ask.topic)));
    }
  }
});

test('every answer fits one message', async () => {
  for (const topic of ['BRIEFING', 'TOP_FINDING', 'WHY_CHANGE', 'RENDEMEN__SUPPLIER', 'SUGAR__DAY', 'PRODUCTION', 'COMPARE', 'SETTINGS', 'HELP', 'UNKNOWN', 'LOT', 'PHOTO', 'LOT_COMPARE']) {
    const reply = await fake().answers.reply(access('owner'), { topic, guessed: false }, now);
    assert.ok(reply.lines.length >= 1 && reply.lines.length <= 6, `${topic}: ${reply.lines.length}`);
    assert.ok(reply.choices.length <= 3, topic);
  }
});

test('the text numbers its choices after the limits', () => {
  assert.equal(replyText({ lines: ['A', 'B'], limits: ['C'], choices: [{ label: 'D', ask: {} }, { label: 'E', ask: {} }], context: {} }),
    'A\nB\n\nC\n\n1. D\n2. E');
  assert.equal(replyText({ lines: ['A'], limits: [], choices: [], context: {} }), 'A');
});

test('kloter answers on real notes', { skip: !process.env.TEST_DATABASE_URL }, async t => {
  const f = await rolesFixture(t);
  const answers = f.app.get(Answers), owner = f.accessOf('owner'), admin = f.accessOf('admin');
  const say = (as, ask, at) => answers.reply(as, { guessed: false, ...ask }, new Date(at));

  const receipt = await f.truck(makmur, '2026-11-16T08:00:00+07:00');
  const early = await say(admin, { topic: 'LOT', code: MKM }, '2026-11-16T13:00:00+07:00');
  assert.deepEqual(early.lines, [`${MKM}, Kebun Makmur, 9.500 kg`, 'Masuk 16 Nov 08.00, pengesahan belum tercatat', 'Wajan pertama turun: belum tercatat',
    'Digiling: belum tercatat', 'Batch dan gula: belum tercatat', 'Selesai: belum tercatat']);
  assert.deepEqual(early.context, { topic: 'LOT', code: MKM, documentId: receipt.document_id });
  assert.ok(!early.choices.some(({ ask }) => ask.topic === 'FORWARD'), 'only owners forward');

  const unknown = await say(owner, { topic: 'LOT', code: 'XXX-010126-1A' }, '2026-11-16T13:00:00+07:00');
  assert.match(unknown.lines[0], /XXX-010126-1A tidak ditemukan/);
  assert.equal(unknown.choices[0].ask.topic, 'STOCK');

  const photo = await say(admin, { topic: 'PHOTO', code: MKM }, '2026-11-16T13:00:00+07:00');
  assert.deepEqual(photo.attachment, { kind: 'photo', documentId: receipt.document_id });

  const lot = await f.approve(receipt, 'Kebun Makmur');
  const other = await f.book(rejo, '2026-11-16T09:00:00+07:00');
  const page = await f.page([rejo], '2026-11-16T22:00:00+07:00');
  await f.validate(page, { milling: [f.milling(other, '2026-11-16T12:12:00+07:00')] });
  for (const as of [owner, admin]) {
    const wait = await say(as, { topic: 'LOT_COMPARE', metric: 'wait', code: lot.code }, '2026-11-16T23:00:00+07:00');
    assert.deepEqual(wait.lines, [`${MKM} sudah menunggu 15 jam.`, 'Rata-rata pabrik 3,2 jam (30 hari terakhir).']);
    assert.equal(wait.choices[0].ask.topic, 'STOCK');
    assert.equal(wait.choices.some(({ ask }) => ask.topic === 'FORWARD'), as === owner);
  }
  const milled = await say(owner, { topic: 'LOT_COMPARE', metric: 'wait', code: other.code }, '2026-11-16T23:00:00+07:00');
  assert.equal(milled.lines[0], `${other.code} menunggu 3,2 jam sebelum digiling.`);
  const open = await say(owner, { topic: 'LOT_COMPARE', metric: 'rendemen', code: lot.code }, '2026-11-16T23:00:00+07:00');
  assert.match(open.lines[0], /Rendemen .* belum bisa dihitung/);

  await f.cooked(other, [{ A: 300, B: 110 }]);
  const done = await say(owner, { topic: 'LOT', code: other.code }, Date.now() + 1000);
  assert.equal(done.lines[2], 'Wajan pertama turun: 16 Nov 21.10');
  assert.equal(done.lines[3], 'Digiling: 16 Nov 12.12');
  assert.equal(done.lines[4], '1 batch, gula 410 kg (A 300 kg, B 110 kg)');
  const pagePhoto = (await say(owner, { topic: 'PHOTO', code: other.code }, Date.now() + 1000)).choices.find(({ ask }) => ask.topic === 'PHOTO');
  assert.equal(pagePhoto.ask.documentId, page.document_id);
  assert.deepEqual((await say(owner, pagePhoto.ask, Date.now() + 1000)).attachment, { kind: 'photo', documentId: page.document_id });

  const stock = await say(admin, { topic: 'STOCK' }, '2026-11-16T23:00:00+07:00');
  assert.match(stock.lines.join('\n'), /Belum digiling: 9\.500 kg \(1 kloter\)/);
  assert.equal(stock.choices[0].ask.code, MKM);
  assert.match((await say(admin, { topic: 'TASKS' }, '2026-11-16T23:00:00+07:00')).lines.join('\n'), /Tidak ada nota/);
  const period = { from: '2026-11-01T00:00:00+07:00', before: '2026-12-01T00:00:00+07:00' };
  for (const topic of ['PRODUCTION', 'COMPARE', 'BRIEFING', 'WAIT__SUPPLIER']) {
    assert.ok((await say(owner, { topic, period }, '2026-12-09T08:00:00+07:00')).lines.length, topic);
  }
});
