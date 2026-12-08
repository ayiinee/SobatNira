const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { ADMIN, MKM, OWNER, makmur, rolesFixture } = require('./helpers/whatsapp-flow.cjs');

const options = { skip: process.env.TEST_DATABASE_URL ? false : 'TEST_DATABASE_URL not set' };
const SECOND = '+12025550113', HOUR = 3_600_000;
/** 10:00 WIB tomorrow, outside every quiet hour. */
const noon = new Date(`${new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}T03:00:00Z`);

async function fixture(t, { admins = 1 } = {}) {
  delete process.env.OPENROUTER_API_KEY;
  const f = await rolesFixture(t);
  const { Conversation } = require('../dist/whatsapp/conversation.js');
  const { WhatsAppSchedule } = require('../dist/whatsapp/schedule.js');
  const conversation = f.app.get(Conversation), schedule = f.app.get(WhatsAppSchedule);
  const owns = await f.link('owner', OWNER), first = admins ? await f.link('reviewer', ADMIN) : null;
  const say = (text, { phone = OWNER, quote = null, at = noon, id = randomUUID() } = {}) => f.asAdapter(() => conversation.receive(
    { phone, chat: phone, message_id: id, quoted_message_id: quote, text, media: false }, new Date(at)));
  const told = async context => {
    const receipt = `wa-${randomUUID()}`;
    await f.admin.query(`INSERT INTO sobatnira.whatsapp_messages(tenant_id,factory_id,link_id,kind,text,context,status,provider_message_id,sent_at)
      VALUES ($1,$2,$3,'NEWS','x',$4,'SENT',$5,clock_timestamp())`, [f.tenant, f.factory, owns.id, context, receipt]);
    return receipt;
  };
  const out = async kind => (await f.admin.query(`SELECT id,link_id,text,available_at,context FROM sobatnira.whatsapp_messages
    WHERE factory_id=$1 AND kind=$2 ORDER BY created_at,id`, [f.factory, kind])).rows;
  const requests = async () => (await f.admin.query('SELECT * FROM sobatnira.whatsapp_requests WHERE factory_id=$1', [f.factory])).rows;
  /** Marks a queued message as delivered and returns its receipt. */
  const deliver = async ({ id }) => {
    await f.admin.query("UPDATE sobatnira.whatsapp_messages SET status='SENT',sent_at=clock_timestamp(),provider_message_id=$2 WHERE id=$1", [id, `wa-${id}`]);
    return `wa-${id}`;
  };
  return { ...f, owns, first, say, told, out, requests, deliver, schedule };
}

test('tolong cek reaches every linked admin with its kloter', options, async t => {
  const f = await fixture(t);
  await f.truck(makmur, noon.toISOString());
  const id = randomUUID(), quote = await f.told({ code: MKM });
  const reply = await f.say('tolong cek *kenapa*\n1. lama', { quote, id });
  assert.match(reply.message.text, /Diteruskan ke 1 admin/);
  await f.say('tolong cek *kenapa*\n1. lama', { quote, id });
  const [request, ...more] = await f.out('REQUEST');
  assert.deepEqual(more, []);
  assert.equal(request.link_id, f.first.id);
  assert.match(request.text, new RegExp(`Kloter ${MKM}`));
  assert.match(request.text, /"tolong cek kenapa 1\. lama"/);
  assert.equal((await f.requests()).length, 1);
});

test('a guessed request waits for a yes', options, async t => {
  const f = await fixture(t);
  const { Conversation } = require('../dist/whatsapp/conversation.js');
  f.app.get(Conversation).model = Promise.resolve(async () => ({ topic: 'FORWARD', metric: 'NONE', period: 'NONE' }));
  const ask = await f.say('bilang ke orang kantor soal itu');
  f.app.get(Conversation).model = undefined;
  assert.match(ask.message.text, /Teruskan ke admin\?[\s\S]*1\. Ya/);
  assert.deepEqual(await f.out('REQUEST'), []);
  assert.match((await f.say('iya', { at: Date.now() })).message.text, /Diteruskan/);
  assert.match((await f.out('REQUEST'))[0].text, /bilang ke orang kantor/);
});

test('without an admin nothing is created', options, async t => {
  const f = await fixture(t, { admins: 0 });
  assert.match((await f.say('TERUSKAN cek gudang')).message.text, /Belum ada admin/);
  assert.deepEqual(await f.requests(), []);
});

test('the first answer reaches the owner, the second admin is told', options, async t => {
  const f = await fixture(t);
  const other = randomUUID();
  await f.admin.query('INSERT INTO auth.users(id,email) VALUES ($1,$2)', [other, `sari-${other}@example.test`]);
  await f.admin.query("INSERT INTO sobatnira.tenant_memberships(tenant_id,user_id) VALUES ($1,$2)", [f.tenant, other]);
  await f.admin.query("INSERT INTO sobatnira.factory_memberships(tenant_id,factory_id,user_id,role) VALUES ($1,$2,$3,'admin')", [f.tenant, f.factory, other]);
  const { code } = await f.links.issue({ ...f.accessOf('admin'), userId: other }, { phone: SECOND });
  await f.links.connect(SECOND, code);
  assert.match((await f.say('TERUSKAN cek gudang')).message.text, /2 admin/);
  const quotes = new Map();
  for (const row of await f.out('REQUEST')) quotes.set(row.link_id, await f.deliver(row));
  const mine = quotes.get(f.first.id); quotes.delete(f.first.id);
  const night = new Date(noon.getTime() + 14 * HOUR);
  const answers = await Promise.all([f.say('sudah *beres*', { phone: ADMIN, quote: mine, at: night }), f.say('aman', { phone: SECOND, quote: [...quotes.values()][0], at: night })]);
  assert.deepEqual(answers.map(({ message }) => /diteruskan ke owner/i.test(message.text) ? 'first' : /sudah dijawab/.test(message.text) ? 'late' : message.text).sort(), ['first', 'late']);
  const [answer, ...more] = await f.out('REQUEST_ANSWER');
  assert.deepEqual(more, []);
  assert.equal(answer.link_id, f.owns.id);
  assert.ok(answer.available_at <= new Date(), 'the owner asked, so quiet hours do not hold it');
  assert.match(answer.text, /cek gudang/);
  assert.match(answer.text, /"(sudah beres|aman)"/);
  const [row] = await f.requests();
  assert.ok(row.answered_at && row.answered_by);
});

test('an admin asks about the kloter of a request without answering it', options, async t => {
  const f = await fixture(t);
  await f.truck(makmur, noon.toISOString());
  await f.say('tolong cek', { quote: await f.told({ code: MKM }) });
  const [request] = await f.out('REQUEST');
  const quote = await f.deliver(request);
  assert.match(request.text, /1\. Foto nota\n2\. Posisi kloter/);
  assert.equal((await f.say('1', { phone: ADMIN, quote })).message.attachment, true);
  assert.match((await f.say('2', { phone: ADMIN, quote })).message.text, /Kebun Makmur/);
  assert.equal((await f.requests())[0].answered_at, null);
  assert.match((await f.say('sudah saya cek, aman', { phone: ADMIN, at: noon })).message.text, /Balas pesan permintaan/);
});

test('a request in quiet hours is its own message when they end', options, async t => {
  const f = await fixture(t);
  const late = new Date(noon.getTime() + 13 * HOUR);
  assert.match((await f.say('TERUSKAN cek gudang', { at: late })).message.text, /05\.30/);
  const [request] = await f.out('REQUEST');
  assert.equal(request.available_at.toISOString(), new Date(noon.getTime() + 19.5 * HOUR).toISOString());
});

test('four waking hours without an answer are reported once', options, async t => {
  const f = await fixture(t);
  await f.say('TERUSKAN cek gudang');
  const [row] = await f.requests();
  const set = at => f.admin.query('UPDATE sobatnira.whatsapp_requests SET created_at=$2 WHERE id=$1', [row.id, at]);
  await set(noon);
  await f.schedule.tick(new Date(noon.getTime() + 3.9 * HOUR));
  assert.equal((await f.out('REQUEST_ANSWER')).length, 0);
  // 21.00: an hour and a half counts before the night, the rest after 05.30.
  await set(new Date(noon.getTime() + 11 * HOUR));
  await f.schedule.tick(new Date(noon.getTime() + 21.9 * HOUR));
  assert.equal((await f.out('REQUEST_ANSWER')).length, 0);
  for (const at of [22.1, 23]) await f.schedule.tick(new Date(noon.getTime() + at * HOUR));
  const [told, ...more] = await f.out('REQUEST_ANSWER');
  assert.deepEqual(more, []);
  assert.match(told.text, /belum dijawab[\s\S]*cek gudang/i);
});

test('a long note is refused, and another factory cannot answer', options, async t => {
  const f = await fixture(t);
  assert.match((await f.say(`TERUSKAN ${'a'.repeat(501)}`)).message.text, /500 huruf/);
  assert.deepEqual(await f.requests(), []);
  assert.match((await f.say(`TERUSKAN ${'a'.repeat(500)}`)).message.text, /Diteruskan/);
  const quote = await f.deliver((await f.out('REQUEST'))[0]);
  await f.admin.query("UPDATE sobatnira.factory_memberships SET is_active=false WHERE user_id=$1 AND factory_id=$2", [f.reviewer, f.factory]);
  assert.deepEqual(await f.say('beres', { phone: ADMIN, quote }), { target: 'stranger' });
  assert.equal((await f.requests())[0].answered_at, null);
});

test('an empty TERUSKAN asks for the message', options, async t => {
  const f = await fixture(t);
  assert.match((await f.say('teruskan')).message.text, /TERUSKAN/);
  assert.deepEqual(await f.requests(), []);
});
