const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { cell, documentFixture, pageNote, truckNote } = require('./integration/document-fixture.cjs');

const options = { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 };

test('KIRIM on a receipt creates its kloter identity once', options, async t => {
  const f = await documentFixture(t);
  const receipt = async (over, sent) => {
    const target = await f.send(truckNote(over), sent);
    const result = await f.act(target, 'CONFIRM', {}, sent);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return { target, kloter: (await f.status(target, sent?.operator)).kloter };
  };
  const first = await receipt({});
  assert.deepEqual(first.kloter, { code: 'MKM-161126-1A', arrived_at: '2026-11-16T03:30:00.000Z', arrival_estimated: false,
    operator_name: 'Operator 1' });
  assert.equal(f.requests[0].captured_on, new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date()));
  assert.equal((await receipt({ weight: 8000 })).kloter.code, 'MKM-161126-2A');
  assert.equal((await receipt({ supplier: 'Kebun Mukmin' })).kloter.code, 'MKM-161126-1B');
  const late = await receipt({ date: '2026-11-14' });
  assert.deepEqual([late.kloter.code, late.kloter.arrived_at, late.kloter.arrival_estimated],
    ['MKM-141126-1A', '2026-11-14T03:30:00.000Z', true]);

  // A lot that already carries the next code keeps it.
  await f.admin.query(`INSERT INTO sobatnira.lots(id,tenant_id,factory_id,supplier_id,received_at,display_code)
    VALUES ($1,$2,$3,$4,now(),'REJ-161126-1A')`, [randomUUID(), f.tenant, f.factory, f.suppliers['Kebun Rejo']]);
  assert.equal((await receipt({ supplier: 'Kebun Rejo' })).kloter.code, 'REJ-161126-2A');

  const task = await f.task(first.target);
  assert.equal((await f.mobile(`review-tasks/${task.id}`)).body.kloter.code, 'MKM-161126-1A');
  const returned = await f.mobile(`documents/${first.target.document_id}/return`, 'POST', { revision_id: task.revision_id,
    expected_version: task.version, reason_code: 'CHECK_PHOTO', comment: 'Periksa berat.', request_operator_follow_up: true });
  assert.equal(returned.status, 200, JSON.stringify(returned.body));
  const reopened = await f.status(first.target);
  const again = await f.act({ document_id: first.target.document_id, revision_id: reopened.id }, 'CONFIRM', {}, { at: '2026-11-16T09:00:00Z' });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.deepEqual((await f.status({ document_id: first.target.document_id, revision_id: reopened.id })).kloter, first.kloter);

  const pair = [await f.send(truckNote({ date: '2026-11-15' })), await f.send(truckNote({ date: '2026-11-15' }), { operator: 1 })];
  const confirmed = await Promise.all(pair.map((target, operator) => f.act(target, 'CONFIRM', {}, { operator })));
  assert.deepEqual(confirmed.map(({ status }) => status), [200, 200]);
  const codes = await Promise.all(pair.map(async (target, operator) => (await f.status(target, operator)).kloter.code));
  assert.deepEqual(codes.sort(), ['MKM-151126-1A', 'MKM-151126-2A']);
});

test('a receipt uses the known supplier and asks about a future date', options, async t => {
  const f = await documentFixture(t);
  const misread = await f.status(await f.send(truckNote({ supplier: 'Kebun Mokmur' })));
  assert.equal(misread.can_confirm, true);
  const supplier = misread.extraction.header.supplier_name;
  assert.deepEqual([supplier.normalized_value, supplier.raw_value, supplier.source], ['Kebun Makmur', 'Kebun Mokmur', 'SYSTEM_DERIVED']);
  assert.deepEqual(misread.issues.map(({ code }) => code), ['SUPPLIER_NAME_MATCHED']);
  const unknown = await f.status(await f.send(truckNote({ supplier: 'Sumber Jaya' })));
  assert.deepEqual([unknown.can_confirm, unknown.issues.map(({ code }) => code)], [true, ['SUPPLIER_NEW']]);

  const target = await f.send(truckNote({ date: '2999-01-01' }));
  const future = await f.status(target);
  assert.deepEqual([future.can_confirm, future.pending_question.field_path, future.pending_question.issue_code],
    [false, 'header.arrival_date', 'FUTURE_DATE']);
  const answer = value => f.act(target, 'ANSWER', { question_id: future.pending_question.id, value });
  assert.equal((await answer('2998-01-01')).status, 400);
  const fixed = await answer('2026-11-16');
  assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
  assert.equal((await f.status(fixed.body)).can_confirm, true);
});

test('a page finds its receipts and an unclear brix does not hold back approval', options, async t => {
  const f = await documentFixture(t);
  const confirm = async target => assert.equal((await f.act(target)).status, 200);
  await confirm(await f.send(truckNote()));
  const pending = await f.send(truckNote({ supplier: 'Kebun Rejo', weight: 8640 }));
  const note = pageNote([{ sticker: ['2026-11-16', 'Kebun Makmur', 9500], rows: [[1, '07:30', 82, null]] },
    { sticker: ['2026-11-16', 'Kebun Rejo', 8640], rows: [[2, '08:30', 80]] }]);
  note.cane_blocks[0].batches[0].brix = cell('brix', null, 'ILLEGIBLE');
  const page = await f.send(note);
  const waiting = await f.status(page);
  assert.equal(waiting.extraction.cane_blocks[0].cane_label.normalized_value, 'MKM-161126-1A');
  assert.deepEqual([waiting.pending_question.field_path, waiting.pending_question.issue_code], ['cane_blocks.1.cane_label', 'RECEIPT_NOT_CONFIRMED']);
  await confirm(pending);
  // A code typed without its punctuation is still the same kloter.
  const answered = await f.act(page, 'ANSWER', { question_id: waiting.pending_question.id, value: 'rej 161126 1a' });
  assert.equal(answered.status, 200, JSON.stringify(answered.body));
  const ready = await f.status(answered.body);
  assert.deepEqual([ready.can_confirm, ready.extraction.cane_blocks[1].cane_label.normalized_value], [true, 'REJ-161126-1A']);
  assert.deepEqual(ready.kloter_links.map(link => [link.code, link.status]), [['MKM-161126-1A', 'PENDING'], ['REJ-161126-1A', 'PENDING']]);
  await confirm(answered.body);
  const task = await f.task(page);
  const refused = await f.mobile(`documents/${page.document_id}/validate`, 'POST', { revision_id: task.revision_id,
    expected_version: task.version, decision: 'VALIDATED', milling: [] });
  // Only the missing milling entries are left to solve, not the unread brix.
  assert.match(JSON.stringify(refused.body), /Lengkapi penggilingan/);
});
