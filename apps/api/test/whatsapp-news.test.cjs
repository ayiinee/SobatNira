const assert = require('node:assert/strict');
const { test } = require('node:test');
const { ADMIN, MKM, OWNER, REJ, makmur, rejo, rolesFixture } = require('./helpers/whatsapp-flow.cjs');

const options = { skip: process.env.TEST_DATABASE_URL ? false : 'TEST_DATABASE_URL not set' };
const day = (time, date = 16) => `2026-11-${date}T${time}:00+07:00`;

async function fixture(t, { linked = true } = {}) {
  const f = await rolesFixture(t);
  if (linked) {
    await f.link('reviewer', ADMIN);
    await f.link('owner', OWNER);
  }
  const news = async () => (await f.admin.query(`SELECT n.kind,n.dedupe_key AS key,n.data,n.occurred_at,
      ARRAY(SELECT m.role FROM sobatnira.whatsapp_deliveries d JOIN sobatnira.whatsapp_links l ON l.id=d.link_id
        JOIN sobatnira.factory_memberships m ON (m.factory_id,m.user_id)=(l.factory_id,l.user_id) WHERE d.news_id=n.id ORDER BY m.role) AS roles
    FROM sobatnira.whatsapp_news n WHERE n.factory_id=$1 ORDER BY n.created_at,n.dedupe_key`, [f.factory])).rows;
  return { ...f, news };
}

test('KIRIM on a receipt tells admin and owner once', options, async t => {
  const f = await fixture(t);
  const target = await f.truck(makmur, day('08:12'));
  const [item] = await f.news();
  assert.deepEqual([item.kind, item.key, item.roles], ['TRUCK_IN', target.document_id, ['admin', 'owner']]);
  const { taskId, ...data } = item.data;
  assert.ok(taskId);
  assert.deepEqual(data, { code: MKM, documentId: target.document_id, caneKg: 9500, caneType: 'BL', brix: 18.5,
    arrivedAt: new Date(day('08:12')).toISOString(), estimated: false, unapproved: true });

  await f.giveBack(target);
  const { rows: [current] } = await f.db.query('SELECT current_revision_id AS revision_id FROM source_documents WHERE id=$1', [target.document_id]);
  assert.equal((await f.act({ ...target, ...current }, 'CONFIRM', {}, { at: day('08:40') })).status, 200);
  await f.approve({ ...target, ...current }, 'Kebun Makmur');
  assert.equal((await f.news()).length, 1);
});

test('a page reports each kloter the first time only', options, async t => {
  const f = await fixture(t);
  await f.book(makmur, day('08:00'));
  await f.book(rejo, day('09:00'));
  const third = { sticker: ['2026-11-16', 'Kebun Mukmin', 7000], rows: [] };
  const lot = await f.book(third, day('10:00'));
  const cooking = async () => (await f.news()).filter(item => item.kind === 'COOKING');
  const sheet = await f.page([makmur, rejo], day('22:10'));
  const first = await cooking();
  assert.deepEqual(first.map(item => [item.data.code, item.data.firstPanAt, item.data.productionDate, item.data.unapproved, item.roles]), [
    [MKM, new Date(day('19:40')).toISOString(), '2026-11-16', true, ['admin', 'owner']],
    [REJ, new Date(day('21:10')).toISOString(), '2026-11-16', true, ['admin', 'owner']]]);
  assert.ok(first.every(item => item.data.documentId === sheet.document_id && !('waitHours' in item.data)));

  await f.page([makmur, rejo, third], day('22:40'));
  const grown = await cooking();
  assert.deepEqual(grown.map(item => item.data.code), [MKM, REJ, lot.code]);
  assert.equal(grown[2].data.firstPanAt, null, 'the time of the photo is never a cooking time');
});

test('a note approved without KIRIM is news at approval', options, async t => {
  const f = await fixture(t);
  const target = await f.send(undefined, { at: day('08:00') });
  const { body } = await f.mobile('review-tasks?status=MANUAL_REVIEW_REQUIRED&page_size=100');
  const task = body.items.find(item => item.document_id === target.document_id);
  const values = { 'header.arrival_date': '2026-11-16', 'header.supplier_name': 'Kebun Makmur', 'header.cane_type': 'BL',
    'header.net_weight_kg': 9500 };
  const manual = await f.mobile(`documents/${target.document_id}/manual-draft`, 'POST', { revision_id: task.revision_id,
    expected_version: task.version, document_type: 'TRUCK_ARRIVAL_NOTE', values, note: 'Dibaca dari foto' });
  assert.ok(manual.status < 300, JSON.stringify(manual.body));
  assert.deepEqual(await f.news(), []);
  await f.approve({ ...target, revision_id: manual.body.revision_id }, 'Kebun Makmur');
  const [item, ...rest] = await f.news();
  assert.deepEqual(rest, []);
  assert.deepEqual([item.kind, item.data.unapproved, item.data.caneKg, item.data.brix], ['TRUCK_IN', false, 9500, null]);
});

test('closing tells the owner with sugar per grade, and again after reopening', options, async t => {
  const f = await fixture(t);
  const lot = await f.book(makmur, day('08:00'));
  const sheet = await f.page([makmur], day('20:30'));
  await f.validate(sheet, { milling: [{ ...f.milling(lot, day('19:00')), juice_produced_liters: '0' }] });
  await f.cooked(lot, [{ A: 410, B: 80 }, { A: 200.5 }]);
  const close = () => f.api(`lots/${lot.id}/closure`, { as: 'reviewer', method: 'POST', body: { synthetic: false } });
  const closed = await close();
  assert.ok(closed.status < 300, JSON.stringify(closed.body));
  await close();
  const done = async () => (await f.news()).filter(item => item.kind === 'LOT_DONE');
  const [item, ...rest] = await done();
  assert.deepEqual(rest, []);
  assert.deepEqual([item.key, item.roles, item.data], [closed.body.closureId, ['owner'], { code: MKM, lotId: lot.id,
    caneKg: 9500, grades: [{ code: 'A', kg: '610.5' }, { code: 'B', kg: '80' }], updated: false }]);

  const reopened = await f.api(`lots/${lot.id}/closure/reopen`, { as: 'reviewer', method: 'POST',
    body: { synthetic: false, closureId: closed.body.closureId, reason: 'Data sintetis diperiksa' } });
  assert.ok(reopened.status < 300, JSON.stringify(reopened.body));
  await close();
  assert.deepEqual((await done()).map(entry => entry.data.updated), [false, true]);
});

test('news that cannot be saved never stops the work', options, async t => {
  const f = await fixture(t);
  await f.admin.query(`ALTER TABLE sobatnira.whatsapp_news ADD CONSTRAINT synthetic_failure CHECK (factory_id<>'${f.factory}') NOT VALID`);
  try {
    const lot = await f.book(makmur, day('08:00'));
    const sheet = await f.page([makmur], day('20:30'));
    await f.validate(sheet, { milling: [{ ...f.milling(lot, day('19:00')), juice_produced_liters: '0' }] });
    await f.cooked(lot, [{ A: 410 }]);
    const closed = await f.api(`lots/${lot.id}/closure`, { as: 'reviewer', method: 'POST', body: { synthetic: false } });
    assert.ok(closed.status < 300, JSON.stringify(closed.body));
  } finally { await f.admin.query('ALTER TABLE sobatnira.whatsapp_news DROP CONSTRAINT synthetic_failure'); }
  assert.deepEqual(await f.news(), []);
});

test('a rolled back KIRIM leaves no news', options, async t => {
  const f = await fixture(t);
  const { recordNews } = require('../dist/whatsapp/news.js');
  const news = { factoryId: f.factory, kind: 'TRUCK_IN', key: 'rolled-back', data: {}, occurredAt: new Date() };
  await assert.rejects(f.db.transaction(async db => {
    assert.equal(await recordNews(db, news), true);
    assert.equal(await recordNews(db, news), false);
    throw new Error('synthetic failure');
  }), /synthetic failure/);
  assert.deepEqual(await f.news(), []);
});

test('someone linked later gets no old news, and switched off means no news', options, async t => {
  const f = await fixture(t, { linked: false });
  await f.link('owner', OWNER);
  await f.truck(makmur, day('08:00'));
  await f.link('reviewer', ADMIN);
  await f.truck(rejo, day('09:00'));
  assert.deepEqual((await f.news()).map(item => item.roles), [['owner'], ['admin', 'owner']]);
  process.env.WHATSAPP_ROLES_ENABLED = 'false';
  await f.truck({ sticker: ['2026-11-16', 'Kebun Mukmin', 7000] }, day('10:00'));
  assert.equal((await f.news()).length, 2);
});
