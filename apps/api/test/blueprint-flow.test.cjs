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

const makmur = { sticker: ['2026-11-16', 'Kebun Makmur', 9500], rows: [[1, '19:40', 82], [2, '20:15', 80]] };
const rejo = { sticker: ['2026-11-16', 'Kebun Rejo', 8640], rows: [[3, '21:10', 81], [4, '21:55', 79, null]] };
const mukmin = { sticker: ['2026-11-15', 'Kebun Mukmin', 7300], rows: [[5, '22:40', 77]] };
const codesOf = revision => revision.extraction.cane_blocks.map(block => block.cane_label.normalized_value);
const at = time => ({ at: `2026-11-16T${time}:00Z` });

async function receipts(f, ...list) {
  for (const { sticker: [date, supplier, weight] } of list) {
    assert.equal((await f.act(await f.send(truckNote({ date, supplier, weight })))).status, 200);
  }
}
async function pages(f) {
  const { rows } = await f.db.query(`SELECT d.id,r.version FROM source_documents d JOIN document_revisions r ON r.id=d.current_revision_id
    WHERE d.document_type='PRODUCTION_NOTE' AND r.extraction IS NOT NULL ORDER BY d.created_at`);
  return rows;
}

test('a later photo of the same page continues that page', options, async t => {
  const f = await documentFixture(t);
  await receipts(f, makmur, rejo, mukmin);
  const first = await f.send(pageNote([makmur]), at('15:00'));
  assert.equal((await f.act(first, 'CONFIRM', {}, at('15:01'))).status, 200);
  // The second operator of the same factory takes over the shift.
  const later = await f.send(pageNote([makmur, rejo, mukmin]), { ...at('16:00'), operator: 1 });
  assert.deepEqual(await pages(f), [{ id: first.document_id, version: 2 }]);
  const target = { document_id: first.document_id, revision_id: later.revision_id };
  const page = await f.status(target, 1);
  assert.deepEqual(codesOf(page), ['MKM-161126-1A', 'REJ-161126-1A', 'MKM-151126-1A']);
  assert.equal(page.can_confirm, true);
  assert.deepEqual(page.changed_fields, ['cane_blocks.1.cane_label', 'cane_blocks.2.cane_label']);
  assert.equal(await f.task(first), undefined);

  // A third photo before KIRIM still reports everything since the last confirmed page.
  const third = await f.send(pageNote([makmur, rejo, { ...mukmin, rows: [...mukmin.rows, [6, '23:20', 78]] }]), { ...at('16:30'), operator: 1 });
  const latest = { document_id: first.document_id, revision_id: third.revision_id };
  assert.deepEqual((await f.status(latest, 1)).changed_fields, ['cane_blocks.1.cane_label', 'cane_blocks.2.cane_label']);
  const confirmed = await f.act(latest, 'CONFIRM', {}, { ...at('16:31'), operator: 1 });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  const task = await f.task(first);
  assert.equal(task.version, 3);

  // The same page once more, with nothing new: the admin's queue is left alone.
  const same = await f.send(pageNote([makmur, rejo, { ...mukmin, rows: [...mukmin.rows, [6, '23:20', 78]] }]), at('17:00'));
  const recorded = await f.status(same);
  assert.deepEqual([recorded.workflow_status, recorded.can_confirm, recorded.issues.map(({ code }) => code)],
    ['ALREADY_RECORDED', false, ['SHEET_ALREADY_RECORDED']]);
  assert.equal((await f.task(first)).id, task.id);
  assert.equal((await pages(f)).length, 1);
});

test('a photo is asked about when the page it continues is not certain', options, async t => {
  const f = await documentFixture(t);
  await receipts(f, makmur, rejo, mukmin);
  const first = await f.send(pageNote([makmur]), at('15:00'));
  await f.act(first, 'CONFIRM', {}, at('15:01'));
  const asks = async (note, options) => (await f.status(await f.send(note, options))).issues.some(({ code }) => code === 'DOCUMENT_REFERENCE_REQUIRED');
  // Other rows under the same kloter, and an older photo that arrives late.
  assert.equal(await asks(pageNote([{ ...makmur, rows: [[5, '08:10', 70]] }]), at('16:00')), true);
  assert.equal(await asks(pageNote([makmur, rejo]), at('14:00')), true);
  const old = await f.status(await f.send(pageNote([{ ...makmur, rows: makmur.rows.slice(0, 1) }]), at('14:30')));
  assert.equal(old.workflow_status, 'ALREADY_RECORDED');
  // BARU always stays a separate page; after it the kloter is on two pages.
  const separate = await f.send(pageNote([makmur, mukmin]), { ...at('16:10'), caption: 'BARU' });
  assert.equal((await pages(f)).some(page => page.id === separate.document_id), true);
  assert.equal(await asks(pageNote([makmur, rejo]), at('17:00')), true);
  assert.deepEqual((await pages(f)).find(page => page.id === first.document_id).version, 1);
});

test('a page read again after a failure moves with its history', options, async t => {
  const f = await documentFixture(t);
  await receipts(f, makmur, rejo);
  const first = await f.send(pageNote([makmur]), at('15:00'));
  await f.act(first, 'CONFIRM', {}, at('15:01'));
  const photo = await f.send(null, at('16:00'));
  const retry = await f.act(photo, 'RETRY_OCR', {}, at('16:05'));
  assert.equal(retry.status, 200, JSON.stringify(retry.body));
  await f.read(pageNote([makmur, rejo]));
  const { rows } = await f.db.query('SELECT id,document_id,version FROM document_revisions WHERE submission_id=$1 ORDER BY version', [photo.submission_id]);
  assert.deepEqual(rows, [{ id: photo.revision_id, document_id: first.document_id, version: 2 },
    { id: retry.body.revision_id, document_id: first.document_id, version: 3 }]);
  assert.deepEqual(await f.quoted(photo.message_id), { document_id: first.document_id, revision_id: retry.body.revision_id });
  const { rows: [message] } = await f.db.query("SELECT outcome->>'document_id' AS id FROM whatsapp_inbound_messages WHERE provider_message_id=$1", [photo.message_id]);
  assert.equal(message.id, first.document_id);
  assert.equal((await f.act({ document_id: first.document_id, revision_id: retry.body.revision_id }, 'CONFIRM', {}, at('16:10'))).status, 200);
});

test('an answered sticker is remembered on the next photo and other factories are never touched', options, async t => {
  const f = await documentFixture(t);
  const unknown = { sticker: ['2026-11-10', 'Sumber Jaya', 4321], rows: [[1, '10:00', 70]] };
  const page = await f.send(pageNote([unknown]), at('15:00'));
  const { pending_question: question } = await f.status(page);
  assert.equal(question.issue_code, 'STICKER_RECEIPT_NOT_FOUND');
  const answer = await f.act(page, 'ANSWER', { question_id: question.id, value: 'LAMA-7' }, at('15:01'));
  assert.equal((await f.act(answer.body, 'CONFIRM', {}, at('15:02'))).status, 200);
  const again = await f.send(pageNote([{ ...unknown, rows: [...unknown.rows, [2, '11:00', 71]] }]), at('16:00'));
  const merged = await f.status({ document_id: page.document_id, revision_id: again.revision_id });
  assert.deepEqual([codesOf(merged), merged.can_confirm], [['LAMA-7'], true]);

  await f.db.query('UPDATE source_documents SET factory_id=$1 WHERE id=$2', [randomUUID(), page.document_id]);
  const elsewhere = await f.send(pageNote([unknown]), at('17:00'));
  assert.equal((await f.status(elsewhere)).pending_question.issue_code, 'STICKER_RECEIPT_NOT_FOUND');
});

test('rows added to an approved kloter bring their juice in the same approval', options, async t => {
  const f = await documentFixture(t);
  const lots = {};
  const validate = async (target, body) => {
    const task = await f.task(target);
    return f.mobile(`documents/${target.document_id}/validate`, 'POST', { revision_id: task.revision_id, expected_version: task.version,
      decision: 'VALIDATED', ...body });
  };
  for (const { sticker: [date, supplier, weight] } of [makmur, rejo]) {
    const target = await f.send(truckNote({ date, supplier, weight }));
    await f.act(target);
    const { kloter } = await f.status(target);
    lots[kloter.code] = randomUUID();
    await f.admin.query(`INSERT INTO sobatnira.lots(id,tenant_id,factory_id,supplier_id,received_at,display_code) VALUES ($1,$2,$3,$4,$5,$6)`,
      [lots[kloter.code], f.tenant, f.factory, f.suppliers[supplier], kloter.arrived_at, kloter.code]);
    const booked = await validate(target, { lot_id: lots[kloter.code], supplier_id: f.suppliers[supplier] });
    assert.equal(booked.status, 200, JSON.stringify(booked.body));
  }
  const milling = (label, liters) => ({ cane_label: label, lot_id: lots[label], occurred_at: '2026-11-16T12:00:00Z', juice_produced_liters: liters });
  const [MKM, REJ] = ['MKM-161126-1A', 'REJ-161126-1A'];
  const first = await f.send(pageNote([makmur, rejo]), at('15:00'));
  await f.act(first, 'CONFIRM', {}, at('15:01'));
  const detail = async () => (await f.mobile(`review-tasks/${(await f.task(first)).id}`)).body;
  assert.deepEqual((await detail()).juice_suggestions, { [MKM]: 230, [REJ]: 230 });
  assert.equal((await validate(first, { milling: [milling(MKM, '230'), milling(REJ, '230')] })).status, 200);

  const more = section => ({ ...section, rows: [...section.rows, [6, '23:20', 78]] });
  const later = await f.send(pageNote([more(makmur), more(rejo)]), at('17:00'));
  const continued = { document_id: first.document_id, revision_id: later.revision_id };
  const { summary } = await import('../integrations/openclaw/operator-copy.mjs');
  const text = summary(await f.status(continued));
  assert.match(text, /🆕 2 baris baru[^]*3\. Wajan 6[^]*6\. Wajan 6[^]*sama seperti yang sudah dikirim[^]*Total:\* 6 masakan/);
  assert.doesNotMatch(text, /\n1\. Wajan/);
  assert.equal((await f.act(continued, 'CONFIRM', {}, at('17:01'))).status, 200);
  assert.deepEqual((await detail()).juice_suggestions, { [MKM]: 345, [REJ]: 345 });
  const balance = async () => (await f.admin.query(`SELECT l.display_code AS code,sum(e.quantity_delta_liters)::int AS liters
    FROM sobatnira.juice_produced_entries e JOIN sobatnira.lots l ON l.id=e.lot_id WHERE l.factory_id=$1 GROUP BY 1 ORDER BY 1`, [f.factory])).rows;
  const topUp = (label, added_liters) => ({ cane_label: label, added_liters });
  const refused = async juice_top_ups => (await validate(first, { milling: [], juice_top_ups })).status;
  assert.equal(await refused([topUp(MKM, '0')]), 400);
  assert.equal(await refused([topUp(MKM, '-5')]), 400);
  assert.equal(await refused([topUp(MKM, '5'), topUp(MKM, '5')]), 400);
  assert.equal(await refused([topUp('XXX-161126-1A', '5')]), 409);

  // A closed kloter stops the whole approval; nothing is booked halfway.
  const scope = [f.tenant, f.factory];
  await f.admin.query(`INSERT INTO sobatnira.lot_closures(tenant_id,factory_id,lot_id,is_synthetic,closed_by) VALUES ($1,$2,$3,false,$4)`,
    [...scope, lots[REJ], f.reviewer]);
  assert.equal(await refused([topUp(MKM, '115'), topUp(REJ, '115')]), 409);
  assert.deepEqual(await balance(), [{ code: MKM, liters: 230 }, { code: REJ, liters: 230 }]);
  await f.admin.query('DELETE FROM sobatnira.lot_closures WHERE lot_id=$1', [lots[REJ]]);

  // Juice that is already reserved does not prevent adding more.
  await f.admin.query(`INSERT INTO sobatnira.juice_reservations(tenant_id,factory_id,lot_id,origin_lot_id,request_id,batch_id,quantity_ml,is_synthetic,created_by)
    VALUES ($1,$2,$3,$3,$4,$5,100000,false,$6)`, [...scope, lots[MKM], randomUUID(), randomUUID(), f.reviewer]);
  const approved = await validate(first, { milling: [], juice_top_ups: [topUp(MKM, '115'), topUp(REJ, '115')] });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.deepEqual(approved.body.milling.map(item => [item.cane_label, item.juice_produced_liters]), [[MKM, '345'], [REJ, '345']]);
  assert.deepEqual(await balance(), [{ code: MKM, liters: 345 }, { code: REJ, liters: 345 }]);
});

test('a receipt typed by the admin gets a kloter identity too', options, async t => {
  const f = await documentFixture(t);
  const target = await f.send(null);
  const { body } = await f.mobile('review-tasks?status=MANUAL_REVIEW_REQUIRED&page_size=100');
  const task = body.items.find(item => item.document_id === target.document_id);
  const change = (action, version, revision, extra) => f.mobile(`documents/${target.document_id}/${action}`, action === 'draft' ? 'PATCH' : 'POST',
    { revision_id: revision, expected_version: version, ...extra });
  const draft = await change('manual-draft', task.version, task.revision_id, { document_type: 'TRUCK_ARRIVAL_NOTE', note: 'Dibaca dari foto.',
    values: { 'header.arrival_date': '2026-11-16', 'header.net_weight_kg': 9500, 'header.cane_type': 'BL' } });
  assert.equal(draft.status, 200, JSON.stringify(draft.body));
  const kloter = async () => (await f.mobile(`review-tasks/${task.id}`)).body.kloter;
  assert.equal(await kloter(), null);
  const named = await change('draft', draft.body.version, draft.body.revision_id, { field_path: 'header.supplier_name', value: 'Kebun Makmur' });
  assert.equal(named.status, 200, JSON.stringify(named.body));
  assert.equal((await kloter()).code, 'MKM-161126-1A');
  const page = await f.send(pageNote([makmur]), at('15:00'));
  assert.equal((await f.status(page)).extraction.cane_blocks[0].cane_label.normalized_value, 'MKM-161126-1A');
});
