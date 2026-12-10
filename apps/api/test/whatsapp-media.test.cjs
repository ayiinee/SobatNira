const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const sharp = require('sharp');
const { ADMIN, MKM, OWNER, makmur, rolesFixture } = require('./helpers/whatsapp-flow.cjs');

const options = { skip: process.env.TEST_DATABASE_URL ? false : 'TEST_DATABASE_URL not set' };

async function fixture(t, { reports = true } = {}) {
  const f = await rolesFixture(t);
  if (reports) process.env.REPORT_EXPORT_ENABLED = 'true'; else delete process.env.REPORT_EXPORT_ENABLED;
  t.after(() => { delete process.env.REPORT_EXPORT_ENABLED; });
  const owns = await f.link('owner', OWNER);
  await f.admin.query('UPDATE sobatnira.whatsapp_links SET quiet_start=NULL,quiet_end=NULL WHERE factory_id=$1', [f.factory]);
  const { ReportExports } = require('../dist/production/report-exports.js');
  const say = async (text, { phone = OWNER, id = randomUUID() } = {}) => (await f.bridge('roles/messages',
    { phone, chat: phone, message_id: id, quoted_message_id: null, text, media: false })).body;
  const media = (id, claim) => fetch(`${f.base}/internal/v1/whatsapp/roles/outbox/${id}/media`,
    { headers: { 'X-Internal-Service-Token': f.token, 'X-Claim-Token': claim } });
  /** The next queued message, as if its waiting time were over. */
  const next = async () => {
    await f.admin.query("UPDATE sobatnira.whatsapp_messages SET available_at=now()-interval '1 second' WHERE factory_id=$1 AND status='QUEUED'", [f.factory]);
    return (await f.bridge('roles/outbox/claim')).body.message;
  };
  const exports = async () => (await f.admin.query('SELECT id,status FROM sobatnira.report_exports WHERE factory_id=$1', [f.factory])).rows;
  return { ...f, owns, say, media, next, exports, reports: f.app.get(ReportExports) };
}

test('a note photo is served upright, small and only for the live claim', options, async t => {
  const f = await fixture(t);
  const { document_id } = await f.truck(makmur, new Date().toISOString());
  const { message } = await f.say(`foto ${MKM}`).then(async first => first.message.attachment ? first
    : f.say(`foto ${(await f.admin.query(`SELECT code FROM ${f.schema}.kloter_codes WHERE document_id=$1`, [document_id])).rows[0].code}`));
  assert.equal(message.attachment, true);
  const ok = await f.media(message.id, message.claim_token);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('content-type'), 'image/jpeg');
  assert.match(ok.headers.get('content-disposition'), /filename="nota\.jpg"/);
  const { format, exif } = await sharp(Buffer.from(await ok.arrayBuffer())).metadata();
  assert.deepEqual([format, exif], ['jpeg', undefined]);
  assert.equal((await f.media(message.id, randomUUID())).status, 404);
  await f.admin.query('UPDATE sobatnira.whatsapp_links SET revoked_at=now() WHERE id=$1', [f.owns.id]);
  assert.equal((await f.media(message.id, message.claim_token)).status, 404);
});

test('a photo of another factory is refused', options, async t => {
  const f = await fixture(t);
  const { message } = await f.say('stok');
  await f.admin.query(`UPDATE sobatnira.whatsapp_messages SET attachment=$2 WHERE id=$1`, [message.id, { kind: 'photo', documentId: randomUUID() }]);
  assert.equal((await f.media(message.id, message.claim_token)).status, 404);
  await f.admin.query(`UPDATE sobatnira.whatsapp_messages SET choices=$2 WHERE id=$1`,
    [message.id, JSON.stringify([{ label: 'x', ask: { topic: 'PHOTO', documentId: randomUUID(), guessed: false } }])]);
  const none = await f.say('1');
  assert.equal(none.message.attachment, false);
  assert.match(none.message.text, /tidak tersedia/);
});

test('a chart is a png', options, async t => {
  const f = await fixture(t);
  const { message } = await f.say('stok');
  await f.admin.query(`UPDATE sobatnira.whatsapp_messages SET attachment=$2 WHERE id=$1`, [message.id, { kind: 'chart', title: 'Rendemen per pemasok', period: '30 hari terakhir',
    chart: { kind: 'bars', metric: 'rendemen', unit: '%', average: 7, points: [{ label: 'A', value: 8, key: 'a' }, { label: 'B', value: 6, key: 'b' }] } }]);
  const got = await f.media(message.id, message.claim_token);
  assert.deepEqual([got.status, got.headers.get('content-type')], [200, 'image/png']);
});

test('a report is made once, waits until it is ready and comes as a file', options, async t => {
  const f = await fixture(t), id = randomUUID();
  const [a, b] = await Promise.all([f.say('kirim laporan minggu lalu dalam excel', { id }), f.say('kirim laporan minggu lalu dalam excel', { id })]);
  assert.deepEqual(a, b);
  assert.match(a.message.text, /Laporan .* sedang disiapkan/);
  assert.equal((await f.exports()).length, 1);
  assert.equal(await f.next(), null, 'not ready yet');
  await f.reports.processOne();
  assert.equal((await f.exports())[0].status, 'READY');
  const file = await f.next();
  assert.deepEqual([file.to, file.attachment], [OWNER, true]);
  const got = await f.media(file.id, file.claim_token);
  assert.equal(got.status, 200);
  assert.match(got.headers.get('content-type'), /spreadsheetml/);
  assert.match(got.headers.get('content-disposition'), /filename="laporan-.*\.xlsx"/);
  assert.equal((await f.bridge(`roles/outbox/${file.id}/result`, { claim_token: file.claim_token, outcome: 'CANCELLED' })).body.acknowledged, true);
  assert.equal(await f.next(), null);
});

test('a report that is too large or failed points to the app', options, async t => {
  const f = await fixture(t);
  await f.say('kirim laporan minggu lalu');
  await f.reports.processOne();
  const { download } = f.reports;
  f.reports.download = async () => Buffer.alloc(10 * 1024 * 1024 + 1);
  const large = await f.next();
  f.reports.download = download;
  assert.equal(large.attachment, false);
  assert.match(large.text, /aplikasi/);
  await f.say('kirim laporan minggu lalu');
  await f.admin.query("UPDATE sobatnira.report_exports SET status='FAILED',finished_at=now() WHERE factory_id=$1 AND status='QUEUED'", [f.factory]);
  const failed = await f.next();
  assert.equal(failed.attachment, false);
  assert.match(failed.text, /belum berhasil/);
});

test('reports are owner only and need the export to be on', options, async t => {
  const f = await fixture(t, { reports: false });
  assert.match((await f.say('kirim laporan minggu lalu')).message.text, /belum aktif/);
  assert.doesNotMatch((await f.say('ringkasan produksi minggu lalu')).message.text, /laporan PDF/i);
  await f.link('reviewer', ADMIN);
  process.env.REPORT_EXPORT_ENABLED = 'true';
  assert.match((await f.say('kirim laporan minggu lalu', { phone: ADMIN })).message.text, /hanya untuk owner/);
  assert.deepEqual(await f.exports(), []);
});
