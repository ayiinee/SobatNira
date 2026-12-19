const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { tmpdir } = require('node:os');
const { correctField, initializeProductionBatchIds, mergeProduction } = require('../dist/documents/revisions');
const { cell, pageNote, truckNote } = require('./integration/document-fixture.cjs');

const copy = import('../integrations/openclaw/operator-copy.mjs');
const id = '12345678-0000-4000-8000-000000000000';
const makmur = { sticker: ['2026-09-26', 'Kebun Makmur', 9500], rows: [[1, '19:40', 82]] };
const rejo = { sticker: ['2026-09-26', 'Kebun Rejo', 8640], rows: [[2, '20:15', 80], [3, '21:10', 81]] };
const page = (...sections) => {
  const note = pageNote(sections, '2026-09-27');
  note.cane_blocks.forEach((block, index) => Object.assign(block.cane_label, sections[index].code === null ? {}
    : { status: 'READ', normalized_value: ['MKM-260926-1A', 'REJ-260926-1A'][index], source: 'SYSTEM_DERIVED', confidence: null }));
  return note;
};
const revision = (extraction, over) => ({ document_id: id, version: 1, processing_status: 'EXTRACTED', issues: [], extraction, ...over });
const receipts = [['MKM-260926-1A', 9500], ['MKM-260926-2A', 7400]].map(([code, net_weight_kg]) =>
  ({ code, supplier: 'Kebun Makmur', receipt_date: '2026-09-26', net_weight_kg }));
const question = (issue_code, issue, candidates = []) => revision(page(makmur, { ...rejo, code: null }), { question_count: 1,
  issues: [{ code: issue_code, field_path: 'cane_blocks.1.cane_label', ...issue }],
  pending_question: { id: randomUUID(), field_path: 'cane_blocks.1.cane_label', issue_code, candidates } });

test('KIRIM on a receipt answers with the kloter and the text for the sticker', async () => {
  const { confirmed, summary } = await copy;
  const kloter = { code: 'MKM-260926-1A', arrived_at: '2026-09-26T07:32:00.000Z', arrival_estimated: false, operator_name: 'Operator 1' };
  const note = truckNote({ date: '2026-09-26' });
  assert.equal(confirmed(revision(note, { kloter })), `✅ *Tebu masuk tercatat*
🔖 Kloter *MKM-260926-1A*
🕐 Masuk 26 Sep 2026, 14.32 · 9.500 kg

🏷️ *Tulis di nota tempel*
TGL 26-09-26 · Kebun Makmur · Brix 18,5 · BL · 9.500 kg
Admin akan mengesahkan. Saya kabari di sini.`);
  assert.match(confirmed(revision(note, { kloter: { ...kloter, arrival_estimated: true } })), /14\.32 \(perkiraan\) · 9\.500 kg/);

  // Receipts written before the new sticker keep their own code.
  const old = structuredClone(note);
  old.header.kloter_code = cell('kloter_code', 'K-243');
  assert.match(confirmed(revision(old, { kloter: null })), /Terkirim ke admin\*\nNota truk #12345678 · kloter \*K-243\*/);
  assert.match(summary(revision(old, { can_confirm: true })), /Kode kloter: \*K-243\*/);

  Object.assign(note.header.supplier_name, { raw_value: 'Kebun Mokmur', source: 'SYSTEM_DERIVED' });
  assert.match(summary(revision(note, { can_confirm: true, issues: [{ code: 'SUPPLIER_NAME_MATCHED', field_path: 'header.supplier_name' }] })),
    /Pemasok: \*Kebun Makmur \(terbaca Kebun Mokmur\)\*/);
});

test('a doubtful sticker is answered by a number', async () => {
  const { answerValue, summary } = await copy;
  const doubtful = question('STICKER_DOUBTFUL', { receipts }, receipts.map(({ code }) => code));
  assert.ok(summary(doubtful).includes(`🤔 *Nota tempel bagian 2 milik tebu yang mana?*
1. MKM-260926-1A · Kebun Makmur · 26 Sep · 9.500 kg
2. MKM-260926-2A · Kebun Makmur · 26 Sep · 7.400 kg
👉 Ketik nomornya, misalnya *1*`), summary(doubtful));
  assert.doesNotMatch(summary(doubtful), /kodenya/);
  const { field_path: path } = doubtful.pending_question;
  assert.deepEqual(answerValue(path, '2', doubtful.pending_question), { value: 'MKM-260926-2A' });
  assert.match(answerValue(path, '3', doubtful.pending_question).error, /1 sampai 2/);
  assert.deepEqual(answerValue(path, 'rej-260926-1a', doubtful.pending_question), { value: 'REJ-260926-1A' });
  assert.deepEqual(answerValue('header.net_weight_kg', '1', { candidates: [9500, 9700] }), { value: 1 });
  assert.deepEqual(answerValue('header.net_weight_kg', '9.500'), { value: 9500 });
  assert.match(answerValue('cane_blocks.0.batches.0.output.hasil_kg', '9.500').error, /titik ribuan/);
  assert.deepEqual(answerValue('header.arrival_date', '26-09-26'), { value: '2026-09-26' });

  const { createBridge } = await import('../integrations/openclaw/index.mjs');
  const actions = [], revision_id = randomUUID();
  const bridge = createBridge({ apiUrl: 'http://127.0.0.1', token: 'fixture', mediaDir: tmpdir(), request(url, options) {
    if (url.pathname.endsWith('open-drafts')) return Response.json({ items: [{ document_id: id, revision_id, summary_sent: true,
      question_id: doubtful.pending_question.id }] });
    if (url.pathname.endsWith('text-events')) { actions.push(JSON.parse(options.body).action); return Response.json({}); }
    return Response.json({ ...doubtful, id: revision_id });
  } });
  const say = body => bridge.handle({ senderId: '+12025550101', conversationId: '+12025550101', messageId: randomUUID(), timestamp: Date.now(), body }, {});
  assert.match((await say('2')).text, /MKM-260926-2A/);
  assert.equal(actions[0].value, 'MKM-260926-2A');
});

test('a sticker without a sent receipt says what to do', async () => {
  const { summary } = await copy;
  const waiting = summary(question('RECEIPT_NOT_CONFIRMED', { receipts: [{ ...receipts[0], code: null, supplier: 'Kebun Rejo' }] }));
  assert.match(waiting, /Nota penerimaan bagian 2 belum di-KIRIM\*\nKebun Rejo · 26 Sep · 9\.500 kg/);
  assert.match(waiting, /lalu foto lagi halaman ini/);
  const missing = summary(question('STICKER_RECEIPT_NOT_FOUND', {}));
  assert.match(missing, /Nota penerimaan bagian 2 belum ada\*/);
  assert.match(missing, /Kloter dari nota tempel\*\nKebun Rejo · 26 Sep · Brix 18,5 · BL · 8\.640 kg/);
  // The kloter ID comes from the receipt: the operator is never asked to type a code.
  assert.doesNotMatch(missing, /JAWAB|kode/i);
  assert.match(missing, /Kirim foto nota penerimaan Kebun Rejo · 26 Sep/);
});

test('a repeated page photo reports only what is new', async () => {
  const { summary, editPath } = await copy;
  const before = page(makmur);
  initializeProductionBatchIds(before);
  const { note, issues } = mergeProduction(before, page({ ...makmur, rows: [...makmur.rows, [4, '22:00', 79]] }, rejo));
  const text = summary(revision(note, { can_confirm: true, issues, changed_fields: issues.map(issue => issue.field_path) }));
  assert.match(text, /📄 \*Halaman yang sama, ada tambahan\*\n🆕 1 kloter baru · 3 baris baru/);
  assert.doesNotMatch(text, /Berubah dari foto sebelumnya/);
  assert.match(text, /1\. Wajan 1 /);
  // Once the page was sent, only the changed rows are repeated, with their own numbers and the page total.
  const continued = summary(revision(note, { can_confirm: true, issues: [...issues, { code: 'PAGE_CONTINUED' }],
    changed_fields: issues.map(issue => issue.field_path) }));
  assert.doesNotMatch(continued, /1\. Wajan 1 /);
  assert.match(continued, /2\. Wajan 4 [^]*3\. Wajan 2 [^]*4\. Wajan 3 [^]*Total: 4 masakan · 322 kg\*/);
  const filled = mergeProduction(page({ ...makmur, rows: [[1, '19:40', null]] }), page(makmur)).issues;
  assert.match(summary(revision(page(makmur), { issues: filled, changed_fields: filled.map(issue => issue.field_path) })),
    /Berubah dari foto sebelumnya\*\n• Baris 1 · Wajan 1 — Berat hasil: \*82 kg\*/);
  assert.equal(summary(revision(null, { workflow_status: 'ALREADY_RECORDED' })),
    '👌 *Sudah tercatat semua*\nTidak ada data baru di foto ini. Tidak perlu KIRIM.');
  assert.deepEqual(editPath(note, 'KLOTER 2 MKM-260926-2A'), { path: 'cane_blocks.1.cane_label', value: 'MKM-260926-2A' });
});

test('a corrected chef, shift or day also changes the sections that carried it', () => {
  const note = page(makmur, rejo);
  note.cane_blocks[1].section.chef = cell('chef', 'INDRA');
  const edited = correctField(note, 'header.chef', 'BUDI', 'OPERATOR_CORRECTION');
  assert.deepEqual(edited.cane_blocks.map(block => block.section.chef.normalized_value), ['BUDI', 'INDRA']);
});

test('UBAH KLOTER uses the section number printed on the page', async () => {
  const { editPath } = await import('../integrations/openclaw/operator-copy.mjs');
  const note = pageNote([{ slot: 1, sticker: ['2026-09-26', 'Kebun Makmur', 9500], rows: [[1, '19:40', 82]] },
    { slot: 3, sticker: ['2026-09-26', 'Kebun Rejo', 8640], rows: [[2, '20:15', 80]] }]);
  assert.deepEqual(editPath(note, 'KLOTER 3 REJ-260926-1A'), { path: 'cane_blocks.1.cane_label', value: 'REJ-260926-1A' });
  assert.match(editPath(note, 'KLOTER 2 REJ-260926-1A').error, /KLOTER 1 /);
});

test('a value that only the second reading saw is marked for checking', async () => {
  const { summary } = await copy;
  const note = page(makmur);
  Object.assign(note.cane_blocks[0].batches[0].output.hasil_kg, { source: 'GEMINI_REREAD', confidence: .8 });
  assert.match(summary(revision(note, { can_confirm: true })), /82 kg 🟡/);
  Object.assign(note.cane_blocks[0].batches[0].output.hasil_kg, { source: 'ADMIN_CORRECTION' });
  assert.doesNotMatch(summary(revision(note, { can_confirm: true })), /82 kg 🟡/);
});

test('a truck that arrived before 07.00 keeps its day in Jakarta', async () => {
  const { summary } = await copy;
  const lot = { supplier: 'Kebun Makmur', received_at: '2026-09-25T22:50:00+00:00', net_weight_kg: '9500' };
  const text = summary(revision(page(makmur), { can_confirm: true, kloter_links: [{ block: 0, code: 'MKM-260926-1A', status: 'MATCHED', lot }] }));
  assert.match(text, /Kebun Makmur · 26 Sep 2026 · 9\.500 kg/);
});

const unclearPage = details => {
  const { pageNote } = require('./integration/document-fixture.cjs');
  const note = pageNote([{ sticker: ['2026-11-17', 'P. Ari Fin', 9100, 'CN', 20],
    rows: [[1, '19:25', 257], [2, '19:45', 257], [3, '21:30', 257]] }], '2026-11-17');
  note.header.production_date = cell('production_date', '2026-11-17', 'AMBIGUOUS');
  note.cane_blocks[0].batches[0].pan_number = cell('pan_number', 1, 'ILLEGIBLE');
  note.cane_blocks[0].batches[2].output.hasil_kg.confidence = .5;
  details?.(note.cane_blocks[0].batches);
  return revision(note, { processing_status: 'NEEDS_CLARIFICATION', question_count: 4,
    pending_question: { id: randomUUID(), field_path: 'header.production_date', issue_code: 'OCR_VISION_DISAGREE', candidates: ['17 u', '17'] } });
};

test('production summary marks unsure and unread values with colours and drops italics', async () => {
  const { summary } = await copy;
  const text = summary(unclearPage());
  assert.ok(!/_[^_\n]+_/.test(text), text);
  for (const part of ['Tanggal 🔴', 'Wajan 🔴', '257 kg 🟡', 'Semua baris: Brix', '🟡 ragu  🔴 tidak terbaca', '━━━━━━━━━━',
    '❓ *Pertanyaan 1 dari 4: Tanggal produksi*']) assert.ok(text.includes(part), `${part}\n${text}`);
  assert.ok(!text.includes('⚠️') && !/ ❓/.test(text), text);
});

test('rows with different details keep their own detail line', async () => {
  const { summary } = await copy;
  const text = summary(unclearPage(rows => { rows[1].brix = cell('brix', 21); }));
  assert.ok(!text.includes('Semua baris'), text);
  assert.equal(text.split('\n').filter(line => /^\s+Brix/.test(line)).length, 3, text);
});
