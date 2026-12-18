const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { ADMIN, MKM, OWNER, REJ, makmur, rejo, rolesFixture } = require('./helpers/whatsapp-flow.cjs');

const options = { skip: process.env.TEST_DATABASE_URL ? false : 'TEST_DATABASE_URL not set' };
const DAY = 86_400_000, MINUTE = 60_000;

async function fixture(t) {
  delete process.env.OPENROUTER_API_KEY;
  const f = await rolesFixture(t);
  const link = await f.link('owner', OWNER);
  const { Outbox } = require('../dist/whatsapp/outbox.js');
  const { Conversation } = require('../dist/whatsapp/conversation.js');
  const outbox = f.app.get(Outbox), conversation = f.app.get(Conversation);
  const say = (text, { phone = OWNER, quote = null, at = 0, media = false, id = randomUUID() } = {}) => f.asAdapter(() => conversation.receive(
    { phone, chat: phone, message_id: id, quoted_message_id: quote, text, media }, new Date(Date.now() + at)));
  /** Sends the reply and returns the id WhatsApp gives it. */
  const sent = async ({ message }) => {
    const receipt = `wa-${randomUUID()}`;
    await f.asAdapter(async () => {
      assert.deepEqual(await outbox.begin(message.id, message.claim_token), { ready: true });
      await outbox.complete(message.id, message.claim_token, { outcome: 'SENT', provider_message_id: receipt });
    });
    return receipt;
  };
  /** Something the bot sent before, without the queue. */
  const told = async (context, { to = link, kind = 'NEWS', choices = [], operator = null } = {}) => {
    const receipt = `wa-${randomUUID()}`;
    await f.admin.query(`INSERT INTO sobatnira.whatsapp_messages(tenant_id,factory_id,link_id,operator_id,kind,text,context,choices,status,provider_message_id,sent_at)
      VALUES ($1,$2,$3,$4,$5,'x',$6,$7,'SENT',$8,clock_timestamp())`,
    [to.tenantId, to.factoryId, operator ? null : to.id, operator, kind, context, JSON.stringify(choices), receipt]);
    return receipt;
  };
  const unanswered = async () => (await f.admin.query('SELECT role,question FROM sobatnira.whatsapp_unanswered WHERE factory_id=$1 ORDER BY created_at', [f.factory])).rows;
  return { ...f, owns: link, say, sent, told, unanswered };
}

test('a reply to news knows its kloter for 30 days', options, async t => {
  const f = await fixture(t);
  await f.truck(makmur, '2026-11-16T08:00:00+07:00');
  const quote = await f.told({ code: MKM });
  const soon = await f.say('sudah sampai mana?', { quote, at: 29 * DAY });
  assert.equal(soon.target, 'chat');
  assert.match(soon.message.text, new RegExp(`^${MKM}, Kebun Makmur`));
  const late = await f.say('sudah sampai mana?', { quote, at: 31 * DAY });
  assert.doesNotMatch(late.message.text, new RegExp(MKM));
});

test('a reply to bundled news asks which kloter, and the number answers', options, async t => {
  const f = await fixture(t);
  await f.truck(makmur, '2026-11-16T08:00:00+07:00');
  await f.truck(rejo, '2026-11-16T09:00:00+07:00');
  const which = await f.say('lihat fotonya', { quote: await f.told({ codes: [MKM, REJ] }) });
  assert.equal(which.message.text, `Kloter yang mana?\n\n1. ${MKM}\n2. ${REJ}`);
  const photo = await f.say('2', { quote: await f.sent(which) });
  assert.match(photo.message.text, new RegExp(`Foto nota penerimaan ${REJ}`));
  assert.equal(photo.message.attachment, true);
});

test('a reply to several old notes asks which photo', options, async t => {
  const f = await fixture(t);
  const a = await f.truck(makmur, '2026-11-16T08:00:00+07:00'), b = await f.truck(rejo, '2026-11-16T09:00:00+07:00');
  const quote = await f.told({ codes: [MKM], documents: [{ label: 'Halaman produksi 16 Nov', documentId: b.document_id }] });
  const which = await f.say('lihat fotonya', { quote });
  assert.equal(which.message.text, `Foto yang mana?\n\n1. ${MKM}\n2. Halaman produksi 16 Nov`);
  const receipt = await f.sent(which);
  const shown = async text => {
    const { message } = await f.say(text, { quote: receipt });
    return (await f.admin.query('SELECT attachment FROM sobatnira.whatsapp_messages WHERE id=$1', [message.id])).rows[0].attachment?.documentId;
  };
  assert.deepEqual([await shown('1'), await shown('2')], [a.document_id, b.document_id]);
});

test('an unquoted follow-up works for 30 minutes', options, async t => {
  const f = await fixture(t);
  await f.truck(makmur, '2026-11-16T08:00:00+07:00');
  await f.told({ code: MKM });
  assert.match((await f.say('kapan digiling?', { at: 29 * MINUTE })).message.text, new RegExp(MKM));
  assert.doesNotMatch((await f.say('lihat fotonya', { at: 40 * MINUTE })).message.text, new RegExp(MKM));
});

test('a number picks from the quoted message, else from the last choices', options, async t => {
  const f = await fixture(t);
  const pick = topic => [{ label: topic, ask: { topic, guessed: false } }];
  const quote = await f.told({}, { kind: 'REPLY', choices: pick('TASKS') });
  await f.told({}, { kind: 'REPLY', choices: pick('SETTINGS') });
  await f.told({ code: MKM });
  assert.match((await f.say('7')).message.text, /Pilih angka 1/);
  assert.match((await f.say('1.')).message.text, /WhatsApp saya/);
  assert.match((await f.say('1', { quote })).message.text, /Tidak ada nota/);
  assert.doesNotMatch((await f.say('1', { at: 31 * MINUTE })).message.text, /WhatsApp saya/);
  assert.deepEqual(await f.unanswered(), []);
});

test('an operator who is also owner keeps both', options, async t => {
  const f = await fixture(t);
  const [phone] = f.phones;
  await f.links.disconnect(OWNER);
  const link = await f.link('owner', phone);
  await f.told({}, { to: link, kind: 'REPLY', choices: ['STOCK', 'TASKS'].map(topic => ({ label: topic, ask: { topic, guessed: false } })) });
  assert.match((await f.say('2', { phone })).message.text, /Tidak ada nota/);
  for (const text of ['STATUS', 'status 2', 'KIRIM', 'ubah 2 hasil 26', 'JAWAB Kebun Makmur', 'baru', 'FOTO ULANG', 'jenis truk', 'coba lagi']) {
    assert.deepEqual(await f.say(text, { phone }), { target: 'operator' }, text);
  }
  for (const text of ['stok', 'kirim laporan minggu lalu', 'ubah jam tenang', 'nota baru apa yang belum disahkan']) {
    assert.equal((await f.say(text, { phone })).target, 'chat', text);
  }
  assert.deepEqual(await f.say('', { phone, media: true }), { target: 'operator' });

  const target = await f.send(f.truckNote({ date: '2026-11-16', supplier: 'Kebun Makmur', weight: null }), { at: new Date().toISOString() });
  const { rows: [question] } = await f.admin.query(`SELECT id FROM ${f.schema}.clarification_requests WHERE revision_id=$1 AND status='OPEN' LIMIT 1`, [target.revision_id]);
  assert.ok(question, 'the note has an open question');
  await f.admin.query(`UPDATE ${f.schema}.whatsapp_notices SET status='SENT',question_id=$2,provider_message_id='notice-1' WHERE revision_id=$1`, [target.revision_id, question.id]);
  await f.admin.query(`UPDATE ${f.schema}.whatsapp_inbound_messages SET event=jsonb_set(event,'{chat_id}',to_jsonb($1::text)) WHERE event->>'sender_phone_e164'=$1`, [phone]);
  assert.deepEqual(await f.say('2', { phone }), { target: 'operator' });
  assert.deepEqual(await f.say('apa ini', { phone, quote: 'notice-1' }), { target: 'operator' });
  const { rows: [operator] } = await f.admin.query(`SELECT id FROM ${f.schema}.operator_contacts WHERE phone_e164=$1`, [phone]);
  assert.deepEqual(await f.say('sebentar', { phone, quote: await f.told({}, { to: link, kind: 'OPERATOR_REMINDER', operator: operator.id }) }), { target: 'operator' });
});

test('operators and strangers see no change', options, async t => {
  const f = await fixture(t);
  for (const text of ['stok', '1', 'halo', 'PUTUS']) assert.deepEqual(await f.say(text, { phone: f.phones[1] }), { target: 'operator' }, text);
  for (const text of ['stok', 'SAMBUNG ABCDEFGH', 'PUTUS']) assert.deepEqual(await f.say(text, { phone: ADMIN }), { target: 'stranger' }, text);
  assert.deepEqual(await f.say('', { phone: ADMIN, media: true }), { target: 'stranger' });
});

test('SAMBUNG connects, explains a wrong code, and PUTUS stops', options, async t => {
  const f = await fixture(t);
  const { body } = await f.api('whatsapp-link', { as: 'reviewer', method: 'POST', body: { phone: ADMIN } });
  assert.match((await f.say('SAMBUNG AAAAAAAA', { phone: ADMIN })).text, /Kode/);
  const id = randomUUID(), hello = await f.say(`sambung ${body.code.toLowerCase()}`, { phone: ADMIN, id });
  assert.match(hello.message.text, /tersambung sebagai admin/i);
  assert.deepEqual(await f.say(`sambung ${body.code}`, { phone: ADMIN, id }), hello, 'a repeated delivery');
  assert.match((await f.say('PUTUS', { phone: ADMIN })).text, /diputus/);
  assert.deepEqual(await f.say('stok', { phone: ADMIN }), { target: 'stranger' });
});

test('one question has one answer', options, async t => {
  const f = await fixture(t);
  const id = randomUUID();
  const [a, b] = await Promise.all([f.say('stok', { id }), f.say('stok', { id })]);
  assert.deepEqual(a, b);
  await f.sent(a);
  assert.deepEqual(await f.say('stok', { id }), { target: 'chat', message: null });
});

test('PABRIK switches the factory and answers never mix factories', options, async t => {
  const f = await fixture(t);
  const other = randomUUID();
  await f.admin.query("INSERT INTO sobatnira.factories(id,tenant_id,name) VALUES ($1,$2,'Pabrik Dua')", [other, f.tenant]);
  await f.admin.query("INSERT INTO sobatnira.factory_memberships(tenant_id,factory_id,user_id,role) VALUES ($1,$2,$3,'owner')", [f.tenant, other, f.owner]);
  try {
    await f.truck(makmur, '2026-11-16T08:00:00+07:00');
    const first = await f.told({ code: MKM });
    await f.link('owner', OWNER, other);
    const here = await f.say(`${MKM} sampai mana`);
    assert.match(here.message.text, /^🏭 Pabrik Dua\n[\s\S]*tidak ditemukan/);
    assert.match((await f.say('sampai mana', { quote: first })).message.text, new RegExp(`^🏭 Synthetic.*\n${MKM}`));
    const menu = await f.say('pabrik');
    assert.match(menu.message.text, /1\. Pabrik Dua/);
    await f.sent(menu);
    assert.match((await f.say('2')).message.text, /Synthetic/);
    assert.match((await f.say(`${MKM} sampai mana`)).message.text, /Kebun Makmur/);

    // Pabrik Dua is chosen and has an older menu; the conversation goes on about the first factory.
    await f.links.choose(OWNER, other);
    await f.sent(await f.say('menu'));
    await f.sent(await f.say('sampai mana', { quote: first }));
    for (const text of ['1', 'lihat fotonya', 'teruskan ke admin']) assert.match((await f.say(text)).message.text, /^🏭 Synthetic/, text);
    assert.match((await f.say('stok')).message.text, /^🏭 Pabrik Dua/, 'a new question is about the chosen factory');
  } finally {
    for (const table of ['whatsapp_unanswered', 'whatsapp_messages', 'whatsapp_links', 'factory_memberships']) await f.admin.query(`DELETE FROM sobatnira.${table} WHERE factory_id=$1`, [other]);
    await f.admin.query('DELETE FROM sobatnira.factories WHERE id=$1', [other]);
  }
});

test('a photo from a number that is no operator is explained', options, async t => {
  const f = await fixture(t);
  assert.match((await f.say('', { media: true })).message.text, /nomor operator/);
  assert.match((await f.say('')).message.text, /teks/i);
  assert.deepEqual(await f.unanswered(), []);
});

test('the 21st question in a minute is refused', options, async t => {
  const f = await fixture(t);
  for (let count = 0; count < 20; count++) assert.ok((await f.say('menu')).message);
  assert.match((await f.say('menu')).text, /Tunggu/);
});

test('only failed questions are stored, redacted', options, async t => {
  const f = await fixture(t);
  await f.say('stok');
  await f.say('terima kasih');
  await f.say(`ramalan cuaca hubungi +62 812 3456 7890 atau a@b.co`);
  const { masked } = require('../dist/whatsapp/understand.js');
  assert.equal(await masked(`cuaca ${MKM} besok`), 'cuaca [KLOTER] besok');
  const [row, ...more] = await f.unanswered();
  assert.deepEqual(more, []);
  assert.deepEqual(row, { role: 'owner', question: 'ramalan cuaca hubungi [ANGKA] atau [EMAIL]' });
});

test('a chat that is not the sender is refused, and the route needs the adapter', options, async t => {
  const f = await fixture(t);
  const body = { phone: OWNER, chat: OWNER, message_id: randomUUID(), quoted_message_id: null, text: 'stok', media: false };
  assert.equal((await f.bridge('roles/messages', { ...body, chat: '12345@g.us' })).status, 403);
  assert.equal((await f.bridge('roles/messages', body, { headers: { 'X-Internal-Service-Token': 'wrong' } })).status, 401);
  assert.equal((await f.bridge('roles/messages', { ...body, message_id: '' })).status, 400);
  const { status, body: answer } = await f.bridge('roles/messages', body);
  assert.equal(status, 200);
  assert.match(answer.message.text, /Stok tebu/);
});
