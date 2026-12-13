const assert = require('node:assert/strict');
const { test } = require('node:test');
const { shiftEnd } = require('../dist/whatsapp/delivery-plan.js');
const { ADMIN, MKM, OWNER, makmur, pageNote, rejo, rolesFixture } = require('./helpers/whatsapp-flow.cjs');

const options = { skip: process.env.TEST_DATABASE_URL ? false : 'TEST_DATABASE_URL not set' };
const day = (time, date = 16) => `2026-11-${date}T${time}:00+07:00`;
const at = (time, date) => new Date(day(time, date));

async function fixture(t) {
  const f = await rolesFixture(t);
  await f.link('reviewer', ADMIN);
  await f.link('owner', OWNER);
  const { WhatsAppSchedule } = require('../dist/whatsapp/schedule.js');
  const schedule = f.app.get(WhatsAppSchedule);
  const news = async kind => (await f.admin.query(`SELECT dedupe_key AS key,data,
      (SELECT count(*)::int FROM sobatnira.whatsapp_deliveries d WHERE d.news_id=n.id) AS receivers
    FROM sobatnira.whatsapp_news n WHERE factory_id=$1 AND kind=$2 ORDER BY occurred_at,dedupe_key`, [f.factory, kind])).rows;
  const reminders = async () => (await f.admin.query(`SELECT o.phone_e164 AS phone,m.text FROM sobatnira.whatsapp_messages m
    JOIN ${f.schema}.operator_contacts o ON o.id=m.operator_id WHERE m.factory_id=$1 ORDER BY o.phone_e164`, [f.factory])).rows;
  const tick = (...times) => times.reduce((before, time) => before.then(() => schedule.tick(time)), Promise.resolve());
  return { ...f, schedule, news, reminders, tick };
}

test('a note is old after two hours, once per round', options, async t => {
  const f = await fixture(t);
  const later = minutes => new Date(Date.now() + minutes * 60_000);
  const target = await f.truck(makmur, day('08:00'));
  await f.tick(later(110));
  assert.deepEqual(await f.news('NOTE_OLD'), []);
  await f.tick(later(125), later(130), later(600));
  const [item, ...rest] = await f.news('NOTE_OLD');
  assert.deepEqual([rest, item.receivers, item.data.code, item.data.documentId, item.data.note, Math.floor(item.data.waitHours)],
    [[], 1, MKM, target.document_id, `Nota penerimaan ${MKM}`, 2]);
  await f.giveBack(target);
  const { rows: [current] } = await f.db.query('SELECT current_revision_id AS revision_id FROM source_documents WHERE id=$1', [target.document_id]);
  assert.equal((await f.act({ ...target, ...current }, 'CONFIRM', {}, { at: day('08:40') })).status, 200);
  await f.tick(later(60));
  assert.equal((await f.news('NOTE_OLD')).length, 1);
  await f.tick(later(125));
  assert.equal((await f.news('NOTE_OLD')).length, 2);
});

test("waiting cane uses the owner's target, else twelve hours", options, async t => {
  const f = await fixture(t);
  await f.truck(makmur, day('08:00'));
  await f.book(rejo, day('08:30'));
  await f.page([rejo], day('12:00'));
  await f.tick(at('19:50'));
  assert.deepEqual(await f.news('CANE_WAITING'), []);
  await f.tick(at('20:01'), at('20:02'), at('23:00'));
  const items = await f.news('CANE_WAITING');
  assert.deepEqual(items.map(item => [item.data.code, item.data.waitHours, item.receivers]), [[MKM, 12, 2]]);

  const saved = await f.api('production/insights/targets', { as: 'owner', method: 'POST', body: { targets: [{ metric: 'wait_hours', value: 5 }] } });
  assert.ok(saved.status < 300, JSON.stringify(saved.body));
  const third = await f.truck({ sticker: ['2026-11-17', 'Kebun Mukmin', 7000] }, day('08:00', 17));
  await f.tick(at('12:50', 17), at('13:10', 17));
  assert.deepEqual((await f.news('CANE_WAITING')).map(item => item.data.documentId).slice(1), [third.document_id]);
});

test('no production photo one hour before shift end reminds the operator seen this shift', options, async t => {
  const f = await fixture(t);
  await f.truck(makmur, day('08:00'));
  await f.tick(at('12:59'));
  assert.deepEqual([await f.reminders(), await f.news('NO_REPORT')], [[], []]);
  await f.tick(at('13:00'), at('13:30'));
  const [reminder, ...rest] = await f.reminders();
  assert.deepEqual([rest, reminder.phone, await f.news('NO_REPORT')], [[], f.phones[0], []]);
  assert.match(reminder.text, /sif pagi.*14\.00/s);
  await f.tick(at('14:00'), at('14:05'));
  assert.deepEqual((await f.news('NO_REPORT')).map(item => [item.key, item.data.note, item.receivers]), [[at('14:00').toISOString(), 'pagi', 1]]);
  assert.equal((await f.news('SUMMARY'))[0].data.noReport, true);

  // Nobody was seen in the next shift, so the admin is told at once and only once.
  await f.tick(at('21:00'), at('21:10'), at('22:00'));
  assert.equal((await f.reminders()).length, 1);
  assert.deepEqual((await f.news('NO_REPORT')).map(item => item.data.note), ['pagi', 'siang']);

  // A page photo ends it, even before KIRIM.
  await f.send(pageNote([makmur]), { at: day('02:00', 17) });
  await f.tick(at('05:00', 17), at('06:00', 17));
  assert.equal((await f.news('NO_REPORT')).length, 2);
  // Cane that has been open for days without any work is not a running factory.
  await f.tick(at('13:00', 25), at('14:00', 25));
  assert.equal((await f.news('NO_REPORT')).length, 2);
});

test('a factory without kloter is left alone', options, async t => {
  const f = await fixture(t);
  await f.tick(at('13:00'), at('14:00'), at('21:00'), at('22:00'));
  assert.deepEqual([await f.reminders(), await f.news('NO_REPORT'), await f.news('SUMMARY')], [[], [], []]);
});

test('each shift end gives one summary', options, async t => {
  const f = await fixture(t);
  const lot = await f.book(makmur, day('08:00'));
  await f.book(rejo, day('08:30'));
  const sheet = await f.page([makmur], day('12:00'));
  await f.validate(sheet, { milling: [{ ...f.milling(lot, day('09:00')), juice_produced_liters: '0' }] });
  assert.ok((await f.api(`lots/${lot.id}/closure`, { method: 'POST', body: { synthetic: false } })).status < 300);
  await f.admin.query("UPDATE sobatnira.whatsapp_news SET occurred_at=$2 WHERE factory_id=$1 AND kind='LOT_DONE'", [f.factory, day('13:00')]);
  await f.tick(at('13:59'), at('14:00'), at('14:01'), at('14:30'));
  const [item, ...rest] = await f.news('SUMMARY');
  assert.deepEqual([rest, item.key, item.receivers, item.data], [[], at('14:00').toISOString(), 2, { done: [MKM], noReport: false }]);
  await f.tick(at('22:00'));
  assert.deepEqual((await f.news('SUMMARY')).map(entry => entry.data.done), [[MKM], []]);
  // A server that starts hours after a shift end does not send an old summary.
  await f.tick(at('09:00', 17));
  assert.equal((await f.news('SUMMARY')).length, 2);
});

test('one failing factory does not stop the others and old questions are deleted', options, async t => {
  const f = await fixture(t);
  await f.truck(makmur, day('08:00'));
  for (const age of [29, 31]) await f.admin.query(`INSERT INTO sobatnira.whatsapp_unanswered(tenant_id,factory_id,role,question,created_at)
    VALUES ($1,$2,'owner',$3,$4::timestamptz-make_interval(days=>$5))`, [f.tenant, f.factory, `umur ${age}`, day('14:00'), age]);
  const { WhatsAppLinks } = require('../dist/whatsapp/links.js');
  const links = f.app.get(WhatsAppLinks), all = links.all.bind(links);
  links.all = async () => [{ ...(await all())[0], factoryId: 'not-a-factory' }, ...await all()];
  await f.tick(at('14:00'));
  assert.equal((await f.news('SUMMARY')).length, 1);
  const { rows } = await f.admin.query('SELECT question FROM sobatnira.whatsapp_unanswered WHERE factory_id=$1', [f.factory]);
  assert.deepEqual(rows, [{ question: 'umur 29' }]);
});

/** Synthetic platform admin, quota alert and support request of this fixture's factory; `clean` must run before the fixture goes. */
async function platform(f) {
  const { rows: [{ id }] } = await f.admin.query(`INSERT INTO auth.users(id,aud,role,email,created_at,updated_at)
    VALUES (gen_random_uuid(),'authenticated','authenticated','platform-' || gen_random_uuid() || '@example.invalid',now(),now()) RETURNING id`);
  await f.admin.query('INSERT INTO sobatnira.platform_admins(user_id) VALUES ($1)', [id]);
  return id;
}
const clean = async (f, admin) => {
  await f.admin.query('DELETE FROM sobatnira.quota_alerts WHERE factory_id=$1', [f.factory]);
  await f.admin.query('DELETE FROM sobatnira.support_access_requests WHERE factory_id=$1', [f.factory]);
  if (admin) {
    await f.admin.query('DELETE FROM sobatnira.platform_admins WHERE user_id=$1', [admin]);
    await f.admin.query('DELETE FROM auth.users WHERE id=$1', [admin]);
  }
};
const alert = (f, created) => f.admin.query(`INSERT INTO sobatnira.quota_alerts(factory_id,period,kind,threshold,used,quota,created_at)
  VALUES ($1,'2026-12-01','NOTE',80,400,500,$2)`, [f.factory, created]);

test('quota alert and support request reach the owner once', options, async t => {
  const f = await fixture(t), admin = await platform(f);
  try {
    const [alertedAt, askedAt] = [new Date(Date.now() - 600_000), new Date(Date.now() - 300_000)];
    await alert(f, alertedAt);
    const { rows: [request] } = await f.admin.query(`INSERT INTO sobatnira.support_access_requests(tenant_id,factory_id,requested_by,reason,status,created_at,expires_at)
      VALUES ($1,$2,$3,'Cek stok','PENDING',$4,now()+interval '72 hours') RETURNING id`, [f.tenant, f.factory, admin, askedAt]);
    await f.tick(new Date());
    await f.tick(new Date());
    const quota = await f.news('QUOTA'), support = await f.news('SUPPORT');
    assert.deepEqual(quota.map(item => [item.key, item.receivers, item.data.threshold, item.data.used]), [['2026-12-01:NOTE:80', 1, 80, 400]]);
    assert.deepEqual(support.map(item => [item.key, item.receivers, item.data.event, item.data.reason]), [[`requested:${request.id}`, 1, 'REQUESTED', 'Cek stok']]);
  } finally { await clean(f, admin); }
});

test('platform news alone does not make a shift summary', options, async t => {
  const f = await fixture(t);
  try {
    const end = shiftEnd(new Date());
    await alert(f, new Date(end.getTime() - 60_000));
    await f.tick(new Date(end.getTime() + 60_000));
    assert.equal((await f.news('QUOTA')).length, 1);
    assert.deepEqual(await f.news('SUMMARY'), []);
  } finally { await clean(f); }
});
