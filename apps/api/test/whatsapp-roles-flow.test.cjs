const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { setTimeout: wait } = require('node:timers/promises');
const { ADMIN, OWNER, pageNote, rolesFixture, truckNote } = require('./helpers/whatsapp-flow.cjs');

const options = { skip: process.env.TEST_DATABASE_URL ? false : 'TEST_DATABASE_URL not set', timeout: 120_000 };
const HOUR = 3_600_000;
const wib = (hoursAgo = 0) => new Date(Date.now() + 7 * HOUR - hoursAgo * HOUR).toISOString();
const dateOf = hoursAgo => wib(hoursAgo).slice(0, 10), timeOf = hoursAgo => wib(hoursAgo).slice(11, 16);
const ago = hours => new Date(Date.now() - hours * HOUR).toISOString();

/** The real plugin against the real API. Only WhatsApp itself is replaced by a list of sent messages. */
async function chats(t, f) {
  const { default: plugin } = await import('../integrations/openclaw/index.mjs');
  const mediaDir = mkdtempSync(join(tmpdir(), 'roles-flow-'));
  const environment = { SOBATNIRA_API_URL: f.base, SOBATNIRA_MODE: 'local', WHATSAPP_ADAPTER_INTERNAL_TOKEN: f.token };
  const before = Object.fromEntries(Object.keys(environment).map(name => [name, process.env[name]]));
  Object.assign(process.env, environment);
  const sent = [], warnings = [];
  let dispatch, service;
  const record = (message, more) => { sent.push({ id: `wa-${randomUUID()}`, to: message.to, text: message.text, replyTo: message.replyToId, ...more }); return { messageId: sent.at(-1).id }; };
  plugin.register({ config: {}, pluginConfig: { accountId: 'work', mediaDir }, logger: { info() {}, warn(text) { warnings.push(text); } },
    registerService(value) { service = value; }, on(name, callback) { if (name === 'reply_dispatch') dispatch = callback; },
    runtime: { channel: { outbound: { loadAdapter: async () => ({ sendText: async message => { message.onPlatformSendDispatch?.(); return record(message); },
      async sendMedia(message) { message.onPlatformSendDispatch(); return record(message, { path: message.mediaUrl, file: readFileSync(message.mediaUrl) }); } }) } } } });
  t.after(async () => {
    await service.stop();
    for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
    rmSync(mediaDir, { recursive: true, force: true });
  });
  /** One message from a person; returns what they got back. */
  const say = async (phone, text, { quote, photo } = {}) => {
    const start = sent.length, id = `in-${randomUUID()}`;
    await dispatch({ ctx: { MessageSid: id, Timestamp: Date.now(), SenderE164: phone, BodyForCommands: text, ReplyToId: quote, media: photo && [{ path: photo, contentType: 'image/png' }] },
      originatingChannel: 'whatsapp', originatingAccountId: 'work', originatingChatType: 'direct', sendPolicy: 'allow' },
    { recordProcessed() {}, dispatcher: { sendFinalReply({ text: reply }) { record({ to: phone, text: reply }); return true; }, getQueuedCounts: () => ({}) } });
    return sent.slice(start).filter(message => message.to === phone)[0];
  };
  /** Waits for a message the plugin sends on its own. */
  const arrives = async (phone, pattern, after = 0) => {
    for (let tries = 0; tries < 150; tries++) {
      const found = sent.slice(after).find(message => message.to === phone && pattern.test(message.text));
      if (found) return found;
      await wait(100);
    }
    assert.fail(`${phone} never got ${pattern}: ${JSON.stringify([sent.map(({ to, text }) => [to, text]), warnings])}`);
  };
  const photo = () => {
    const path = join(mediaDir, `${randomUUID()}.png`);
    writeFileSync(path, Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADklEQVQImWP4DwYMEAoAU7oL9W/sIDEAAAAASUVORK5CYII=', 'base64'), Buffer.from(randomUUID())]));
    return path;
  };
  service.start();
  return { sent, say, arrives, photo };
}

test('from a photo in the factory to the owner and back', options, async t => {
  delete process.env.OPENROUTER_API_KEY;
  const f = await rolesFixture(t);
  // Two milled kloter of the last days to compare with.
  const past = [['Kebun Makmur', 9500, 60], ['Kebun Rejo', 8640, 58]].map(([supplier, weight, hours], index) =>
    ({ sticker: [dateOf(hours), supplier, weight], rows: [[index + 1, timeOf(50), 80]], hours }));
  const lots = [];
  for (const item of past) lots.push(await f.book(item, ago(item.hours)));
  const sheet = await f.page(past, ago(48), dateOf(50));
  await f.validate(sheet, { milling: lots.map(lot => f.milling(lot, ago(51))) });

  const chat = await chats(t, f);
  for (const [as, phone] of [['owner', OWNER], ['reviewer', ADMIN]]) {
    const { body } = await f.api('whatsapp-link', { as, method: 'POST', body: { phone } });
    assert.match((await chat.say(phone, `SAMBUNG ${body.code}`)).text, /tersambung sebagai/);
    assert.equal((await f.api('whatsapp-link', { as })).body.connected, true);
    assert.equal((await f.api('whatsapp-link', { as, method: 'PATCH', body: { quiet: null } })).status, 200);
  }
  const forget = () => f.admin.query('UPDATE sobatnira.whatsapp_links SET last_news_at=NULL WHERE factory_id=$1', [f.factory]);

  // The operator works as before: photo, summary, KIRIM.
  const operator = f.phones[0], today = dateOf(0);
  const submit = async note => {
    await chat.say(operator, '', { photo: chat.photo() });
    const before = chat.sent.length;
    await f.read(note);
    await chat.arrives(operator, /Mukmin/i, before);
    const reply = await chat.say(operator, 'KIRIM');
    assert.match(reply.text, /admin/i);
    return reply;
  };
  await submit(truckNote({ date: today, supplier: 'Kebun Mukmin', weight: 7000 }));
  const news = await chat.arrives(OWNER, /Tebu masuk/);
  await chat.arrives(ADMIN, /Tebu masuk/);
  const code = /[A-Z]{3}-\d{6}-\d+[A-Z]/.exec(news.text)[0];

  // The admin approves in the app, then the production page comes in.
  const { rows: [{ document_id }] } = await f.admin.query(`SELECT document_id FROM ${f.schema}.kloter_codes WHERE code=$1`, [code]);
  await f.approve({ document_id, revision_id: (await f.task({ document_id })).revision_id }, 'Kebun Mukmin');
  await forget();
  await submit(pageNote([{ sticker: [today, 'Kebun Mukmin', 7000], rows: [[1, timeOf(0), 82]] }], today));
  const cooking = await chat.arrives(OWNER, /dimasak/);
  assert.match(cooking.text, new RegExp(code));

  // The owner asks by replying to the news and gets numbers with a picture.
  const answer = await chat.say(OWNER, 'kok lama, biasanya berapa jam', { quote: cooking.id });
  assert.match(answer.text, new RegExp(`${code}[\\s\\S]*Rata-rata pabrik`));
  assert.deepEqual([...answer.file.subarray(1, 4)], [...Buffer.from('PNG')]);
  assert.equal(existsSync(answer.path), false);
  assert.match((await chat.say(OWNER, 'tolong cek kenapa lama', { quote: answer.id })).text, /Diteruskan ke 1 admin/);
  const request = await chat.arrives(ADMIN, /kenapa lama/);
  assert.match((await chat.say(ADMIN, 'Wajan 2 sedang diperbaiki', { quote: request.id })).text, /\S/);
  assert.match((await chat.arrives(OWNER, /Wajan 2 sedang diperbaiki/)).text, new RegExp(code));

  // The shift summary shows the same stock as the card in the app.
  const { WhatsAppSchedule } = require('../dist/whatsapp/schedule.js');
  const { shiftEnd } = require('../dist/whatsapp/delivery-plan.js');
  await f.app.get(WhatsAppSchedule).tick(shiftEnd(new Date()));
  const summary = await chat.arrives(OWNER, /Rangkuman sif/);
  const card = await f.api('production/sugar', { as: 'owner' });
  assert.equal(Number(card.body.totals.caneKg), 7000);
  assert.match(summary.text, /Belum digiling[^\n]*7\.000 kg/);

  // Nobody else learns anything, and PUTUS ends it.
  assert.match((await chat.say('+12025550199', 'stok')).text, /belum terdaftar/);
  assert.equal(await chat.say('+12025550199', 'stok'), undefined);
  assert.match((await chat.say(OWNER, 'PUTUS')).text, /diputus/);
  assert.equal((await f.api('whatsapp-link', { as: 'owner' })).body.connected, false);
  const { rows } = await f.admin.query("SELECT status,count(*)::int FROM sobatnira.whatsapp_messages WHERE factory_id=$1 GROUP BY 1", [f.factory]);
  assert.deepEqual(rows.map(row => row.status), ['SENT']);
});
