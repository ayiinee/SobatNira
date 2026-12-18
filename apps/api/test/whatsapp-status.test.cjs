const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const { MKM, REJ, makmur, rejo, rolesFixture } = require('./helpers/whatsapp-flow.cjs');

const options = { skip: !process.env.TEST_DATABASE_URL };
const day = (time, date = 16) => `2026-11-${date}T${time}:00+07:00`;

async function fixture(t) {
  const f = await rolesFixture(t);
  const { FactoryStatusReader } = require('../dist/whatsapp/factory-status.js');
  const reader = f.app.get(FactoryStatusReader);
  const read = time => reader.read(f.accessOf('owner'), new Date(time));
  return { ...f, reader, read };
}

test('a reported truck is pending, not stock; approval makes it stock', options, async t => {
  const f = await fixture(t);
  const target = await f.truck({ sticker: ['2026-11-16', 'Kebun Makmur', 4200] }, day('08:00'));
  const before = await f.read(day('13:00'));
  assert.deepEqual([before.pendingIn, before.unmilled], [{ kg: '4200', notes: 1 }, { kg: '0', lots: 0 }]);
  const [waiting] = before.positions;
  assert.deepEqual([waiting.code, waiting.stage, waiting.unapproved, waiting.caneKg, waiting.waitHours, waiting.supplier, waiting.documentId],
    [MKM, 'PENDING', true, 4200, 5, 'Kebun Makmur', target.document_id]);
  await f.approve(target, 'Kebun Makmur');
  const after = await f.read(day('13:00'));
  assert.deepEqual([after.pendingIn, after.unmilled], [{ kg: '0', notes: 0 }, { kg: '4200', lots: 1 }]);
  assert.deepEqual(after.positions.map(item => [item.code, item.stage, item.unapproved]), [[MKM, 'WAITING', false]]);
  // The same figure as the cane card in the app.
  const card = await f.api('production/sugar', { as: 'owner' });
  assert.equal(card.status, 200, JSON.stringify(card.body));
  assert.equal(Number(card.body.totals.caneKg), 4200);
});

test('a reported page moves its kloter to cooking while stock stays', options, async t => {
  const f = await fixture(t);
  const lots = [await f.book(makmur, day('08:00')), await f.book(rejo, day('09:00'))];
  await f.page([makmur], day('20:30'));
  const status = await f.read(day('21:00'));
  assert.deepEqual([status.unmilled, status.pendingCooking], [{ kg: '18140', lots: 2 }, { kg: '9500', lots: 1 }]);
  assert.deepEqual(status.positions.map(item => [item.code, item.stage, item.unapproved, item.pans]),
    [[REJ, 'WAITING', false, 0], [MKM, 'COOKING', true, 2]]);
  const cooking = status.positions[1];
  assert.deepEqual([cooking.lotId, cooking.firstPanAt, cooking.productionDate], [lots[0].id, new Date(day('19:40')).toISOString(), '2026-11-16']);
});

test('milling at 23.00 is in the 06.00 figures and an older one is listed apart', options, async t => {
  const f = await fixture(t);
  const old = { ...rejo, sticker: ['2026-11-15', ...rejo.sticker.slice(1)] };
  const lots = [await f.book(makmur, day('08:00')), await f.book(old, day('04:00', 15))];
  const sheet = await f.page([makmur, old], day('22:00'));
  await f.validate(sheet, { milling: [f.milling(lots[0], day('23:00')), f.milling(lots[1], day('05:00', 15))] });
  await f.admin.query('UPDATE sobatnira.milling_records SET approved_at=$2 WHERE factory_id=$1', [f.factory, day('05:30', 17)]);
  const status = await f.read(day('06:00', 17));
  assert.deepEqual([status.milled24h, status.lateApproved, status.unmilled, status.pendingCooking],
    [{ kg: '9500', lots: 1 }, { kg: '8640', lots: 1 }, { kg: '0', lots: 0 }, { kg: '0', lots: 0 }]);
  assert.deepEqual(status.positions.map(item => [item.stage, item.unapproved]), [['COOKING', false], ['COOKING', false]]);
  // A kloter nobody closes leaves the list three days after its page was saved. That time is the database clock.
  const later = days => f.read(new Date(Date.now() + days * 86_400_000));
  assert.equal((await later(2)).positions.length, 2);
  assert.deepEqual((await later(4)).positions, []);
});

test('a growing page keeps its first waiting time', options, async t => {
  const f = await fixture(t);
  const lots = [await f.book(makmur, day('08:00')), await f.book(rejo, day('09:00'))];
  const first = await f.page([makmur], day('20:30'));
  const [since] = (await f.read(day('21:00'))).tasks.map(task => task.since);
  assert.ok(since);
  const grown = await f.page([{ ...makmur, rows: [...makmur.rows, [5, '20:50', 79]] }, rejo], day('22:00'));
  assert.equal(grown.document_id, first.document_id);
  const tasks = (await f.read(day('22:30'))).tasks;
  assert.deepEqual(tasks.map(task => [task.documentId, task.since, task.manual, task.type]), [[first.document_id, since, false, 'PRODUCTION_NOTE']]);

  await f.giveBack(first);
  assert.deepEqual((await f.read(day('22:40'))).tasks, []);
  assert.deepEqual((await f.read(day('22:40'))).positions.map(item => item.stage), ['WAITING', 'WAITING']);
  const { rows: [current] } = await f.db.query('SELECT current_revision_id AS revision_id FROM source_documents WHERE id=$1', [first.document_id]);
  assert.equal((await f.act({ document_id: first.document_id, ...current }, 'CONFIRM', {}, { at: day('22:45') })).status, 200);
  const [again] = (await f.read(day('22:50'))).tasks;
  assert.ok(again.since > since, 'a new round starts its own clock');
  await f.validate(first, { milling: lots.map(lot => f.milling(lot, day('20:00'))) });
  assert.deepEqual((await f.read(day('23:00'))).tasks, []);
});

test('an unreadable note waiting for manual entry is a task', options, async t => {
  const f = await fixture(t);
  const target = await f.send(undefined, { at: day('08:00') });
  const { rows } = await f.db.query("SELECT status FROM admin_review_tasks WHERE document_id=$1", [target.document_id]);
  assert.deepEqual(rows, [{ status: 'MANUAL_REVIEW_REQUIRED' }]);
  const status = await f.read(day('09:00'));
  assert.deepEqual(status.tasks.map(task => [task.documentId, task.manual]), [[target.document_id, true]]);
  assert.deepEqual(status.positions, []);
});

test('synthetic rows never count', options, async t => {
  const f = await fixture(t);
  const lot = await f.book(makmur, day('08:00'));
  // A receipt entered in the app may be synthetic; an OCR receipt may not.
  const client = await f.admin.connect();
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL session_replication_role='replica'");
    await client.query('UPDATE sobatnira.sugarcane_stock_movements SET is_synthetic=true WHERE lot_id=$1', [lot.id]);
    await client.query(`UPDATE sobatnira.intake_records SET is_synthetic=true,ocr_document_id=NULL,ocr_revision_id=NULL,
      document_id=gen_random_uuid(),document_revision=1 WHERE lot_id=$1`, [lot.id]);
    await client.query('COMMIT');
  } finally { client.release(true); }
  const status = await f.read(day('09:00'));
  assert.deepEqual([status.unmilled, status.positions], [{ kg: '0', lots: 0 }, []]);
});

test('one kloter is traced by its code, however it is typed', options, async t => {
  const f = await fixture(t);
  assert.equal(await f.reader.lot(f.accessOf('admin'), 'XXX-010126-1A'), undefined);
  const lot = await f.book(makmur, day('08:00'));
  const sheet = await f.page([makmur], day('20:30'));
  const cooking = await f.reader.lot(f.accessOf('admin'), 'mkm 161126 1a', new Date(day('21:00')));
  assert.deepEqual([cooking.code, cooking.stage, cooking.unapproved, cooking.milledAt, cooking.batches, cooking.sugarKg, cooking.closedAt],
    [MKM, 'COOKING', true, null, 0, null, null]);
  assert.ok(cooking.approvedAt);
  await f.validate(sheet, { milling: [f.milling(lot, day('19:00'))] });
  await f.admin.query('INSERT INTO sobatnira.lot_closures(tenant_id,factory_id,lot_id,is_synthetic,closed_by) VALUES ($1,$2,$3,false,$4)',
    [f.tenant, f.factory, lot.id, f.reviewer]);
  const done = await f.reader.lot(f.accessOf('owner'), MKM, new Date(day('09:00', 28)));
  assert.deepEqual([done.stage, done.milledAt, done.pans], ['DONE', new Date(day('19:00')).toISOString(), 2]);
  assert.ok(done.closedAt);
  const other = { ...f.accessOf('owner'), factoryId: randomUUID() };
  assert.equal(await f.reader.lot(other, MKM), undefined);
});
