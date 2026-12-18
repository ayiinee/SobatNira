const assert = require('node:assert/strict');
const { test } = require('node:test');
const { ADMIN, MKM, OWNER, makmur, rejo, rolesFixture } = require('./helpers/whatsapp-flow.cjs');

const options = { skip: process.env.TEST_DATABASE_URL ? false : 'TEST_DATABASE_URL not set' };
const day = (time, date = 16) => `2026-11-${date}T${time}:00+07:00`;

async function fixture(t, { admin = false } = {}) {
  const f = await rolesFixture(t);
  const link = await f.link('owner', OWNER);
  if (admin) await f.link('reviewer', ADMIN);
  const { Outbox } = require('../dist/whatsapp/outbox.js');
  const { recordNews } = require('../dist/whatsapp/news.js');
  const outbox = f.app.get(Outbox);
  const now = new Date(day('09:00'));
  const rows = async () => (await f.admin.query(`SELECT id,kind,status,attempts,context,provider_message_id,text FROM sobatnira.whatsapp_messages
    WHERE factory_id=$1 ORDER BY created_at`, [f.factory])).rows;
  const tell = (kind, key, data = {}, occurredAt = now) => f.db.transaction(db => recordNews(db, { factoryId: f.factory, kind, key, data, occurredAt }));
  const claimAt = async at => (await outbox.claim(at)).message;
  return { ...f, owns: link, outbox, now, rows, tell, claimAt };
}

test('one message is claimed, begun and acknowledged over HTTP', options, async t => {
  const f = await fixture(t);
  const target = await f.truck(makmur, new Date().toISOString());
  await f.admin.query('UPDATE sobatnira.whatsapp_links SET quiet_start=NULL,quiet_end=NULL WHERE factory_id=$1', [f.factory]);
  const { status, body: { message } } = await f.bridge('roles/outbox/claim');
  assert.equal(status, 200);
  assert.deepEqual([message.to, message.attachment, message.reply_to_id], [OWNER, false, null]);
  assert.match(message.text, /^🚛 Tebu masuk/);
  assert.equal((await f.bridge('roles/outbox/claim')).body.message, null);
  const claim_token = message.claim_token;
  assert.deepEqual((await f.bridge(`roles/outbox/${message.id}/begin`, { claim_token })).body, { ready: true });
  assert.deepEqual((await f.bridge(`roles/outbox/${message.id}/begin`, { claim_token })).body, { ready: false });
  const sent = { claim_token, outcome: 'SENT', provider_message_id: 'wa-1' };
  assert.deepEqual((await f.bridge(`roles/outbox/${message.id}/result`, sent)).body, { acknowledged: true });
  assert.deepEqual((await f.bridge(`roles/outbox/${message.id}/result`, sent)).body, { acknowledged: true });
  assert.deepEqual((await f.bridge(`roles/outbox/${message.id}/result`, { ...sent, provider_message_id: 'wa-2' })).body, { acknowledged: false });
  const [row] = await f.rows();
  assert.deepEqual([row.status, row.provider_message_id, row.context.documentId], ['SENT', 'wa-1', target.document_id]);
  assert.ok(message.text.includes(row.context.code));
  assert.ok((await f.links.active(f.owns.id)).lastNewsAt);
  assert.equal((await f.bridge('roles/outbox/claim', {}, { headers: { 'X-Sobatnira-Dispatch-Protocol': '1' } })).status, 426);
  assert.equal((await f.bridge('roles/outbox/claim', {}, { headers: { 'X-Internal-Service-Token': 'wrong' } })).status, 401);
});

test('a member deactivated between claim and begin gets nothing', options, async t => {
  const f = await fixture(t);
  await f.tell('TRUCK_IN', 'a', { code: MKM });
  const message = await f.claimAt(f.now);
  await f.admin.query('UPDATE sobatnira.factory_memberships SET is_active=false WHERE user_id=$1', [f.owner]);
  assert.deepEqual(await f.outbox.begin(message.id, message.claim_token), { ready: false });
  assert.equal((await f.rows())[0].status, 'CANCELLED');
  await f.tell('TRUCK_IN', 'b', { code: MKM });
  assert.equal(await f.claimAt(f.now), null);
});

test('an uncertain delivery is marked and never repeated', options, async t => {
  const f = await fixture(t);
  await f.tell('TRUCK_IN', 'a', { code: MKM });
  const message = await f.claimAt(f.now);
  await f.outbox.begin(message.id, message.claim_token);
  await f.admin.query("UPDATE sobatnira.whatsapp_messages SET lease_until=now()-interval '1 second' WHERE id=$1", [message.id]);
  assert.equal(await f.claimAt(f.now), null);
  assert.equal((await f.rows())[0].status, 'UNKNOWN_DELIVERY');
  // The receipt may still arrive.
  assert.deepEqual(await f.outbox.complete(message.id, message.claim_token, { outcome: 'SENT', provider_message_id: 'late' }), { acknowledged: true });
  assert.equal((await f.rows())[0].status, 'SENT');
});

test('a claim that expired before sending is claimed again', options, async t => {
  const f = await fixture(t);
  await f.tell('TRUCK_IN', 'a', { code: MKM });
  const first = await f.claimAt(f.now);
  await f.admin.query("UPDATE sobatnira.whatsapp_messages SET lease_until=now()-interval '1 second' WHERE id=$1", [first.id]);
  const second = await f.claimAt(f.now);
  assert.equal(second.id, first.id);
  assert.notEqual(second.claim_token, first.claim_token);
  assert.deepEqual(await f.outbox.begin(first.id, first.claim_token), { ready: false });
});

test('parallel claims return one message', options, async t => {
  const f = await fixture(t);
  await f.tell('TRUCK_IN', 'a', { code: MKM });
  const claims = await Promise.all(Array.from({ length: 4 }, () => f.claimAt(f.now)));
  assert.equal(claims.filter(Boolean).length, 1);
  assert.equal((await f.rows()).length, 1);
});

test('news that could not be sent is told later as missed', options, async t => {
  const f = await fixture(t);
  await f.tell('TRUCK_IN', 'a', { code: MKM });
  let message;
  for (let attempt = 0; attempt < 5; attempt++) {
    message = await f.claimAt(f.now);
    assert.deepEqual(await f.outbox.complete(message.id, message.claim_token, { outcome: 'RETRY' }), { acknowledged: true });
    assert.equal(attempt < 4 ? await f.claimAt(f.now) : null, null, 'waits before the next attempt');
    await f.admin.query('UPDATE sobatnira.whatsapp_messages SET available_at=now() WHERE id=$1', [message.id]);
  }
  assert.equal((await f.rows())[0].status, 'FAILED');
  const again = await f.claimAt(new Date(day('11:00')));
  assert.notEqual(again.id, message.id);
  assert.match(again.text, /^🗞️ Kabar yang terlewat/);
});

test('a begun message that never reached WhatsApp is tried again', options, async t => {
  const f = await fixture(t);
  await f.tell('TRUCK_IN', 'a', { code: MKM });
  const first = await f.claimAt(f.now);
  await f.outbox.begin(first.id, first.claim_token);
  assert.deepEqual(await f.outbox.complete(first.id, first.claim_token, { outcome: 'RETRY' }), { acknowledged: true });
  await f.admin.query('UPDATE sobatnira.whatsapp_messages SET available_at=now() WHERE id=$1', [first.id]);
  const second = await f.claimAt(f.now);
  assert.equal(second.id, first.id);
  assert.deepEqual(await f.outbox.begin(second.id, second.claim_token), { ready: true });
});

test('news about different notes keeps them apart', options, async t => {
  const f = await fixture(t, { admin: true });
  await f.admin.query('DELETE FROM sobatnira.whatsapp_links WHERE id=$1', [f.owns.id]);
  const contexts = [];
  const bundle = async (...items) => {
    for (const [index, data] of items.entries()) await f.tell('NOTE_OLD', `${contexts.length}-${index}`, data);
    const message = await f.claimAt(f.now);
    const row = (await f.rows()).find(item => item.id === message.id);
    await f.admin.query("UPDATE sobatnira.whatsapp_messages SET status='CANCELLED' WHERE id=$1", [message.id]);
    contexts.push(row.context);
    return row.context;
  };
  const page = { note: 'Halaman produksi 16 Nov', documentId: f.tenant }, photo = { note: 'Foto yang tidak terbaca', documentId: f.factory };
  assert.deepEqual(await bundle(page, photo), { codes: [], documents: [page, photo].map(({ note: label, documentId }) => ({ label, documentId })) });
  assert.deepEqual(await bundle({ code: MKM, documentId: f.owner }, page), { codes: [MKM], documents: [{ label: page.note, documentId: page.documentId }] });
  assert.deepEqual(await bundle({ code: MKM, documentId: f.owner }, { code: MKM, documentId: f.factory }), { code: MKM });
  assert.deepEqual(await bundle(page), { documentId: page.documentId });
});

test('several kloter in one message keep their codes, and muted news is dropped', options, async t => {
  const f = await fixture(t);
  await f.tell('TRUCK_IN', 'a', { code: MKM, documentId: f.tenant });
  await f.tell('COOKING', 'b', { code: 'REJ-161126-1A' });
  const message = await f.claimAt(f.now);
  assert.match(message.text, /^🗞️ 2 kabar baru/);
  assert.deepEqual((await f.rows())[0].context, { codes: [MKM, 'REJ-161126-1A'] });
  await f.outbox.begin(message.id, message.claim_token);
  await f.outbox.complete(message.id, message.claim_token, { outcome: 'SENT', provider_message_id: 'wa' });
  await f.api('whatsapp-link', { as: 'owner', method: 'PATCH', body: { muted: ['TRUCK_IN'] } });
  await f.tell('TRUCK_IN', 'c', { code: MKM });
  assert.equal(await f.claimAt(new Date(Date.now() + 3_600_000)), null);
  const { rows } = await f.admin.query('SELECT 1 FROM sobatnira.whatsapp_deliveries WHERE factory_id=$1 AND dropped_at IS NOT NULL', [f.factory]);
  assert.equal(rows.length, 1);
});

test('a summary has the stock of the moment it is sent', options, async t => {
  const f = await fixture(t);
  await f.book(makmur, day('08:00'));
  await f.book(rejo, day('09:00'));
  await f.admin.query('UPDATE sobatnira.whatsapp_deliveries SET dropped_at=now() WHERE factory_id=$1', [f.factory]);
  await f.tell('SUMMARY', 's', {}, new Date(day('14:00')));
  const message = await f.claimAt(new Date(day('14:00')));
  assert.match(message.text, /^🏭 Rangkuman sif pagi, 16 Nov\n\nStok tebu resmi\n• Belum digiling: 18\.140 kg \(2 kloter\)/);
  const [row] = await f.rows();
  assert.deepEqual([row.kind, row.context], ['SUMMARY', { topic: 'STOCK', codes: [MKM, 'REJ-161126-1A'] }]);
});

test('switched off, the routes say so', options, async t => {
  const f = await fixture(t);
  process.env.WHATSAPP_ROLES_ENABLED = 'false';
  assert.equal((await f.bridge('roles/outbox/claim')).status, 404);
});
