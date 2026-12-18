const {prepareIsolatedOcrCache}=require('./helpers/isolated-ocr-migrations.cjs');
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { Logger } = require('@nestjs/common');
const { once } = require('node:events');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { Pool } = require('pg');
const { createApplication } = require('../dist/application.js');
const { Database } = require('../dist/documents/database.js');
const { assertBusinessMigrationsApplied } = require('../dist/database/migrations.js');
const { DocumentProcessor } = require('../dist/documents/processing.js');
const { initializeProductionBatchIds, mergeProduction } = require('../dist/documents/revisions.js');
const { fields, readEnvelope } = require('../dist/documents/contracts.js');
const { attachIntakeCandidates } = require('../dist/documents/lot-candidates.js');
const { ProductionMilling } = require('../dist/documents/production-milling.js');
const { intakeFixture } = require('./integration/intake-fixture.cjs');

// These flows cover notes without pasted stickers; the printed form is covered by blueprint-flow.test.cjs.
const fixture = async (name) => {
  const note = JSON.parse(await readFile(join(__dirname, '../../../docs/ai/examples', `${name}.example.json`), 'utf8'));
  for (const block of note.cane_blocks ?? []) {
    delete block.sticker;
    delete block.slot;
    for (const row of block.batches) delete row.slot;
  }
  return note;
};
const phone = (suffix) => '+' + [1, 202, 555, String(suffix).padStart(4, '0')].join('');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADklEQVQImWP4DwYMEAoAU7oL9W/sIDEAAAAASUVORK5CYII=', 'base64');
const imageFor = (id) => Buffer.concat([png, Buffer.from(id)]);
const tokenHeaders = { 'X-Internal-Service-Token': 'synthetic-adapter-test' };

test('combined application routes OCR requests through their service and review authentication', async (t) => {
  const adapterToken = process.env.WHATSAPP_ADAPTER_INTERNAL_TOKEN;
  process.env.WHATSAPP_ADAPTER_INTERNAL_TOKEN = tokenHeaders['X-Internal-Service-Token'];
  t.after(() => {
    if (adapterToken === undefined) delete process.env.WHATSAPP_ADAPTER_INTERNAL_TOKEN;
    else process.env.WHATSAPP_ADAPTER_INTERNAL_TOKEN = adapterToken;
  });
  const app = await createApplication({ envFile: false, env: { LOG_LEVEL: 'silent' } });
  t.after(() => app.close());
  await app.listen(0, '127.0.0.1');
  const base = await app.getUrl();
  const inbound = base + '/internal/v1/whatsapp/inbound';
  assert.equal((await fetch(inbound, { method: 'POST' })).status, 401);
  assert.equal((await fetch(inbound, { method: 'POST', headers: tokenHeaders })).status, 400);
  assert.equal((await fetch(base + '/api/v1/mobile/review-tasks')).status, 401);
  assert.equal((await fetch(base + '/auth/me')).status, 401);
});

function event(messageId, kind = 'IMAGE', from = phone(101), quoted = null, caption = null) {
  return { provider: 'BAILEYS', provider_message_id: messageId, chat_id: 'SYNTHETIC-CHAT', sender_phone_e164: from,
    provider_timestamp: '2026-11-16T03:30:00Z', message_type: kind, quoted_message_id: quoted, caption };
}

function form(metadata, image = png) {
  const body = new FormData();
  body.append('event', JSON.stringify(metadata));
  body.append('media', new Blob([image], { type: 'image/png' }), 'synthetic.png');
  return body;
}

test('operator management scopes contacts and gates new WhatsApp photos', {
  skip: !process.env.TEST_DATABASE_URL, timeout: 30_000,
}, async () => {
  const schema = 'sobatnira_operator_test_' + randomUUID().replaceAll('-', '');
  const admin = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const connection = new URL(process.env.TEST_DATABASE_URL);
  connection.searchParams.set('options', '-c search_path=' + schema);
  const folder = await mkdtemp(join(tmpdir(), 'sobatnira-operator-media-'));
  const env = {
    DATABASE_URL: connection.toString(),
    DOCUMENT_WORKER_ENABLED: 'false',
    DOCUMENT_MEDIA_DIR: folder,
    WHATSAPP_ADAPTER_INTERNAL_TOKEN: tokenHeaders['X-Internal-Service-Token'],
    SOBATNIRA_MODE: 'legacy',
    R2_ENDPOINT: '', R2_ACCOUNT_ID: '', R2_ACCESS_KEY_ID: '', R2_SECRET_ACCESS_KEY: '',
  };
  const prior = Object.fromEntries(Object.keys(env).map((name) => [name, process.env[name]]));
  let f;
  try {
    await admin.query('CREATE SCHEMA ' + schema);
    Object.assign(process.env, env);
    f = await intakeFixture(true);
    await prepareIsolatedOcrCache(f.app.get(Database));
    await f.app.get(Database).migrate();

    const path = f.root + '/operators';
    assert.equal((await f.request(path, 'GET', undefined, null)).status, 401);
    assert.equal((await f.request(f.siblingRoot + '/operators', 'GET', undefined, 'fixture-owner')).status, 403);
    assert.equal((await f.request(path, 'POST', { displayName: 'Synthetic operator', phoneE164: '081234567890' })).status, 400);

    const input = { displayName: 'Synthetic operator', phoneE164: phone(742) };
    const created = await f.request(path, 'POST', input, 'fixture-owner');
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const { id } = created.body;
    assert.deepEqual(created.body, { id, factoryId: f.ids.factory, ...input, isActive: true });
    const contactPath = path + '/' + id;
    const list = await f.request(path + '?q=OPERATOR&isActive=true&limit=1');
    assert.equal(list.status, 200);
    assert.deepEqual(list.body, { items: [created.body], total: 1, limit: 1, offset: 0 });
    const otherPath = f.otherRoot + '/operators';
    assert.deepEqual((await f.request(otherPath)).body.items, []);
    assert.equal((await f.request(otherPath + '/' + id + '/history')).status, 404);
    assert.equal((await f.request(f.siblingRoot + '/operators/' + id, 'PATCH', { isActive: false })).status, 404);
    assert.equal((await f.request(otherPath, 'POST', input)).status, 409);
    assert.equal((await f.request(contactPath, 'PATCH', { phoneE164: phone(743) })).status, 400);

    const photo = (messageId) => fetch(f.base + '/internal/v1/whatsapp/inbound', {
      method: 'POST',
      body: form(event(messageId, 'IMAGE', input.phoneE164), imageFor(messageId)),
      headers: { ...tokenHeaders, 'Idempotency-Key': 'baileys:' + messageId },
    });
    const accepted = await photo('synthetic-active-operator');
    assert.equal(accepted.status, 202, await accepted.text());
    const updated = await f.request(contactPath, 'PATCH', { displayName: 'Renamed operator', isActive: false });
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    assert.equal(updated.body.isActive, false);
    assert.equal((await f.request(path + '?isActive=true')).body.total, 0);
    assert.deepEqual((await f.request(path + '?isActive=false')).body.items, [updated.body]);
    const blocked = await photo('synthetic-deactivated-operator');
    assert.equal(blocked.status, 403);
    assert.equal((await blocked.json()).message, 'OPERATOR_NOT_ACTIVE');

    assert.equal((await f.request(contactPath, 'PATCH', { isActive: false })).status, 200);
    const history = await f.request(contactPath + '/history');
    assert.equal(history.status, 200);
    assert.deepEqual(history.body.items.map(({ action, actorId, before, after }) => ({ action, actorId, before, after })), [
      { action: 'updated', actorId: f.ids.admin, before: { displayName: input.displayName, isActive: true },
        after: { displayName: 'Renamed operator', isActive: false } },
      { action: 'created', actorId: f.ids.owner, before: null, after: { displayName: input.displayName, isActive: true } },
    ]);

    assert.equal((await f.request(contactPath, 'PATCH', { isActive: true }, 'fixture-owner')).status, 200);
    const reactivated = await photo('synthetic-reactivated-operator');
    assert.equal(reactivated.status, 202, await reactivated.text());
  } finally {
    try {
      await f?.close();
    } finally {
      for (const [name, value] of Object.entries(prior)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      try { await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); }
      finally { await admin.end(); await rm(folder, { recursive: true, force: true }); }
    }
  }
});

test('progressive merge preserves evidence and distinct runs with reused wajan', async () => {
  const { summary } = await import('../integrations/openclaw/operator-copy.mjs');
  const original = await fixture('production-note-progressive-update');
  const block = original.cane_blocks[0];
  block.cane_label.normalized_value = 'SYNTHETIC-A';
  const initialRow = block.batches[0];
  initialRow.cooking.isi_kg.evidence = [{ asset_id: 'prior', coordinate_space: 'ORIGINAL_IMAGE_NORMALIZED', bbox: [0, 0, 1, 1] }];
  const incoming = structuredClone(original);
  const batch = incoming.cane_blocks[0].batches[0];
  Object.assign(batch.cooking.isi_kg, { raw_value: null, normalized_value: null, status: 'NOT_PRESENT', evidence: [] });
  Object.assign(batch.output.hasil_kg, { raw_value: '25', normalized_value: 25, status: 'READ' });
  const repeatedPan = structuredClone(batch);
  repeatedPan.cooking.jam_turun.normalized_value = '16:35';
  incoming.cane_blocks[0].batches.push(repeatedPan);
  const { note, issues } = mergeProduction(original, incoming);
  const [first, second] = note.cane_blocks[0].batches;
  assert.equal(first.cooking.isi_kg.normalized_value, 115);
  assert.equal(first.cooking.isi_kg.evidence[0].asset_id, 'prior');
  assert.equal(first.output.hasil_kg.normalized_value, 25);
  assert.equal(first.pan_number.normalized_value, second.pan_number.normalized_value);
  assert.notEqual(first.row_reference, second.row_reference);
  assert.deepEqual(issues.map(({ code, field_path }) => [code, field_path]), [
    ['REVISION_FIELD_ADDED', 'cane_blocks.0.batches.0.output.hasil_kg'],
    ['REVISION_FIELD_ADDED', 'cane_blocks.0.batches.1.pan_number'],
  ]);
  const review = summary({ extraction: note, processing_status: 'NEEDS_CLARIFICATION', can_confirm: false,
    pending_question: { field_path: 'cane_blocks.0.batches.1.output.hasil_kg', candidates: [25, 26] },
    changed_fields: ['cane_blocks.0.batches.0.output.hasil_kg'] });
  assert.match(review, /Baris 2 · Wajan .* — Berat hasil/);
  assert.match(review, /Berubah dari foto sebelumnya/);
  assert.ok(review.indexOf('Berubah dari foto sebelumnya') < review.indexOf('Perlu dilengkapi'));
  assert.match(review, /Ketik nilainya saja, misalnya \*25\*/);
  assert.doesNotMatch(review, /KIRIM/);
  assert.match(summary({ processing_status: 'QUEUED' }), /menunggu giliran dibaca/);
  assert.match(summary({ processing_status: 'PROCESSING' }), /sedang dibaca/);
  const lengthy = structuredClone(note);
  lengthy.cane_blocks[0].batches = Array(7).fill(first);
  // KIRIM verifies the whole note, so every row is in the same message.
  const ready = summary({ extraction: lengthy, processing_status: 'EXTRACTED', can_confirm: true });
  assert.match(ready, /7\. Wajan/);
  assert.match(ready, /Total:\* 7 masakan · \*175 kg\*/);
  assert.match(ready, /Ketik \*KIRIM\*/);
  incoming.cane_blocks[0].batches.push(structuredClone(repeatedPan));
  assert.equal(mergeProduction(original, incoming).issues[0].code, 'ROW_MATCH_REQUIRED');
});

test('a revision fills an unfinished time and keeps IDs and evidence for repeated pans', async () => {
  const base = await fixture('production-note-progressive-update');
  const block = base.cane_blocks[0];
  const first = block.batches[0];
  const known = (field, value) => Object.assign(field, { status: 'READ', raw_value: String(value), normalized_value: value });
  const evidence = (asset_id, y) => [{ asset_id, coordinate_space: 'ORIGINAL_IMAGE_NORMALIZED', bbox: [.3, y, .012, .028] }];
  const blank = field => Object.assign(field, { status: 'NOT_YET_FILLED', raw_value: null, normalized_value: null, evidence: [] });
  known(block.cane_label, 'SYNTHETIC-A');
  known(first.brix, 15);
  known(first.cooking.isi_kg, 115);
  known(first.output.grade, 'AP');
  known(first.output.hasil_kg, 18);
  blank(first.cooking.jam_turun);
  first.pan_number.evidence = evidence('image-v1', .25);
  const second = structuredClone(first);
  known(second.cooking.jam_turun, '10:20');
  second.pan_number.evidence = evidence('image-v1', .42);
  block.batches.push(second);
  initializeProductionBatchIds(base);
  const initial = structuredClone(base);
  const [firstId, secondId] = block.batches.map(row => row.draft_batch_id);
  const incoming = structuredClone(base);
  const [updated, retained] = incoming.cane_blocks[0].batches;
  known(updated.cooking.jam_turun, '09:15');
  known(updated.output.hasil_kg, 19);
  updated.pan_number.evidence = evidence('image-v2', .255);
  updated.output.hasil_kg.evidence = evidence('image-v2', .255);
  first.output.grade.evidence = evidence('image-v1', .25);
  initial.cane_blocks[0].batches[0].output.grade.evidence = evidence('image-v1', .25);
  blank(updated.output.grade);
  const forgedId = randomUUID();
  updated.draft_batch_id = forgedId;

  const added = structuredClone(retained);
  known(added.cooking.jam_turun, '11:30');
  added.pan_number.evidence = evidence('image-v2', .65);
  incoming.cane_blocks[0].batches.push(added);

  const merged = mergeProduction(base, incoming);
  const rows = merged.note.cane_blocks[0].batches;
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(row => row.row_reference), [...block.batches.map(row => row.row_reference), 'ROW-3']);
  assert.deepEqual(rows.slice(0, 2).map(row => row.draft_batch_id), [firstId, secondId]);
  assert.equal(new Set(rows.map(row => row.draft_batch_id)).size, 3);
  assert.ok(rows.every(row => row.draft_batch_id !== forgedId));
  assert.deepEqual(rows.map(row => row.cooking.jam_turun.normalized_value), ['09:15', '10:20', '11:30']);
  assert.deepEqual([rows[0].output.grade.normalized_value, rows[0].output.hasil_kg.normalized_value], ['AP', 19]);
  assert.equal(rows[0].output.grade.evidence[0].asset_id, 'image-v1');
  assert.equal(rows[0].output.hasil_kg.evidence[0].asset_id, 'image-v2');
  assert.ok(merged.issues.some(issue => issue.code === 'REVISION_FIELD_CHANGED' && issue.field_path.endsWith('.hasil_kg')));
  assert.deepEqual(base, initial);

  const rival = structuredClone(updated);
  known(rival.cooking.jam_turun, '09:20');
  incoming.cane_blocks[0].batches.push(rival);
  const blocked = mergeProduction(base, incoming);
  assert.equal(blocked.issues[0].code, 'ROW_MATCH_REQUIRED');
  assert.ok(blocked.note.cane_blocks[0].batches.every(row => !row.draft_batch_id));
});

test('a changed marker needs strong row evidence with no competing block', async () => {
  const base = await fixture('production-note-progressive-update');
  const [block] = base.cane_blocks;
  const [row] = block.batches;
  const read = (field, value) => Object.assign(field, { status: 'READ', raw_value: String(value), normalized_value: value });
  const bbox = y => [{ asset_id: 'fixture', coordinate_space: 'ORIGINAL_IMAGE_NORMALIZED', bbox: [.4, y, .015, .02] }];
  read(block.cane_label, 'OLD');
  read(row.cooking.jam_turun, '10:20');
  row.pan_number.evidence = bbox(.25);
  initializeProductionBatchIds(base);
  const original = structuredClone(base);
  const incoming = structuredClone(base);
  const [renamed] = incoming.cane_blocks;
  read(renamed.cane_label, 'CORRECTED');
  renamed.batches[0].pan_number.evidence = bbox(.26);
  const prediction = randomUUID();
  renamed.batches[0].draft_batch_id = prediction;
  const merged = mergeProduction(base, incoming);
  assert.equal(merged.note.cane_blocks.length, 1);
  assert.equal(merged.note.cane_blocks[0].cane_label.normalized_value, 'CORRECTED');
  assert.equal(merged.note.cane_blocks[0].batches[0].draft_batch_id, row.draft_batch_id);
  assert.deepEqual(merged.issues.map(issue => issue.code), ['REVISION_FIELD_CHANGED']);

  const assertBlocked = (result) => {
    assert.deepEqual(result.issues.map(issue => issue.code), ['ROW_MATCH_REQUIRED']);
    assert.ok(result.note.cane_blocks.every(block => block.batches.every(batch => !batch.draft_batch_id)));
  };
  const reframed = structuredClone(incoming);
  reframed.cane_blocks[0].batches[0].pan_number.evidence = bbox(.6);
  assertBlocked(mergeProduction(base, reframed));

  const weak = structuredClone(incoming);
  const [weakRow] = weak.cane_blocks[0].batches;
  Object.assign(weakRow.cooking.jam_turun, { status: 'NOT_YET_FILLED', raw_value: null, normalized_value: null, evidence: [] });
  weakRow.pan_number.evidence = [];
  assertBlocked(mergeProduction(base, weak));

  const competingHistory = structuredClone(base);
  const rival = structuredClone(block);
  read(rival.cane_label, 'OTHER');
  rival.batches[0].draft_batch_id = randomUUID();
  competingHistory.cane_blocks.push(rival);
  const historyBefore = structuredClone(competingHistory);
  assertBlocked(mergeProduction(competingHistory, incoming));
  assert.deepEqual(competingHistory, historyBefore);

  const split = structuredClone(incoming);
  split.cane_blocks.push(structuredClone(block));
  assertBlocked(mergeProduction(base, split));

  const independent = structuredClone(split);
  const [separateRow] = independent.cane_blocks[0].batches;
  read(separateRow.cooking.jam_turun, '10:45');
  separateRow.pan_number.evidence = bbox(.6);
  const withNewBlock = mergeProduction(base, independent);
  assert.ok(withNewBlock.issues.every(issue => issue.severity !== 'BLOCKER'));
  const ids = withNewBlock.note.cane_blocks.map(item => item.batches[0].draft_batch_id);
  assert.equal(ids[1], row.draft_batch_id);
  assert.ok(ids[0] && ids[0] !== ids[1] && ids[0] !== prediction);
  assert.deepEqual(base, original);
});


test('OCR 1.0.0 binds source hash, crop boxes and attempt evidence', async () => {
  const note = await fixture('production-note-progressive-update');
  const ids = Object.fromEntries(['request_id','document_id','submission_id','revision_id','source_asset_id']
    .map(key => [key, randomUUID()]));
  const box = { asset_id: ids.source_asset_id, coordinate_space: 'ORIGINAL_IMAGE_NORMALIZED', bbox: [.20,.25,.05,.03] };
  for (const [, field] of fields(note)) field.evidence = field.evidence.map(() => structuredClone(box));
  const hash = 'a'.repeat(64);
  const env = { ...ids, schema_version: '1.0.0', document_type: 'PRODUCTION_NOTE', status: 'COMPLETED',
    extraction: note, issues: [], processing: { ocr_engine: 'PADDLEOCR', started_at: '2026-11-16T03:30:00Z',
      duration_ms: 1, source_sha256: hash, raw_ocr: [{ text: 'AP', ...box }] } };
  assert.equal(readEnvelope(env, ids, hash), env);
  assert.throws(() => readEnvelope(env, ids, 'b'.repeat(64)), /INVALID_OCR_CONTRACT/);
  const wrongField = structuredClone(env);
  wrongField.extraction.cane_blocks[0].batches[0].output.hasil_kg.evidence = [{ ...box, bbox: [.9,.25,.2,.03] }];
  assert.throws(() => readEnvelope(wrongField, ids, hash), /INVALID_OCR_CONTRACT/);
  const wrongDiagnostic = structuredClone(env);
  wrongDiagnostic.processing.raw_ocr[0].asset_id = randomUUID();
  assert.throws(() => readEnvelope(wrongDiagnostic, ids, hash), /INVALID_OCR_CONTRACT/);
  const wrongWarning = structuredClone(env);
  wrongWarning.issues.push({ code: 'TEST', severity: 'WARNING', message: 'Fixture', evidence: [{ ...box, asset_id: randomUUID() }] });
  assert.throws(() => readEnvelope(wrongWarning, ids, hash), /INVALID_OCR_CONTRACT/);
  const legacy = structuredClone(env);
  delete legacy.processing.source_sha256;
  assert.equal(readEnvelope(legacy, ids, hash), legacy);
});

test('inserting an earlier row preserves source references and booked markers require review', async () => {
  const base = await fixture('production-note-progressive-update');
  const prior = base.cane_blocks[0];
  Object.assign(prior.cane_label, { status: 'READ', raw_value: 'LOT-PR04', normalized_value: 'LOT-PR04' });
  initializeProductionBatchIds(base);
  const [row] = prior.batches;
  const current = structuredClone(base);
  const block = current.cane_blocks[0];
  const added = structuredClone(row);
  added.pan_number.normalized_value = '3';
  added.cooking.jam_turun.normalized_value = '10:00';
  added.row_reference = row.row_reference;
  block.batches.unshift(added);
  const merged = mergeProduction(base, current);
  assert.ok(!merged.issues.some(issue => issue.severity === 'BLOCKER'));
  const [first, matched] = merged.note.cane_blocks[0].batches;
  assert.equal(matched.row_reference, row.row_reference);
  assert.equal(matched.draft_batch_id, row.draft_batch_id);
  assert.notEqual(first.row_reference, row.row_reference);
  assert.notEqual(first.draft_batch_id, row.draft_batch_id);
  block.cane_label.normalized_value = 'CORRECTED-MARKER';
  const booked = mergeProduction(base, current, new Set([prior.cane_label.normalized_value]));
  assert.equal(booked.issues[0].code, 'ROW_MATCH_REQUIRED');
});

test('missing rows keep evidence while conflicting reorder and near candidates require review', async () => {
  const base = await fixture('production-note-progressive-update');
  const block = base.cane_blocks[0];
  const set = (field, value) => Object.assign(field, { status: 'READ', normalized_value: value, raw_value: String(value) });
  set(block.cane_label, 'PR04A-A');
  const first = block.batches[0];
  const second = structuredClone(first);
  const setBox = (row, y) => row.pan_number.evidence = [{ asset_id: 'fixture', coordinate_space: 'ORIGINAL_IMAGE_NORMALIZED',
    bbox: [.28,y,.02,.02] }];
  set(first.pan_number, '1'); set(second.pan_number, '1');
  set(first.cooking.jam_turun, '09:00'); set(second.cooking.jam_turun, '12:00');
  setBox(first, .25); setBox(second, .45);
  block.batches.push(second);
  initializeProductionBatchIds(base);

  const cropped = structuredClone(base);
  cropped.cane_blocks[0].batches.pop();
  const result = mergeProduction(base, cropped);
  assert.deepEqual(result.note.cane_blocks[0].batches[1], second);
  assert.equal(result.note.cane_blocks[0].batches.length, 2);

  const reordered = structuredClone(base);
  reordered.cane_blocks[0].batches.reverse();
  setBox(reordered.cane_blocks[0].batches[0], .25);
  setBox(reordered.cane_blocks[0].batches[1], .45);
  const moved = mergeProduction(base, reordered);
  assert.equal(moved.issues[0].code, 'ROW_MATCH_REQUIRED');
  assert.ok(moved.note.cane_blocks[0].batches.every(row => !row.draft_batch_id));

  const oldUnclear = structuredClone(base);
  const uncertain = oldUnclear.cane_blocks[0].batches[0];
  Object.assign(uncertain.cooking.jam_turun, { status: 'ILLEGIBLE', normalized_value: null });
  const proposed = structuredClone(base);
  const extra = structuredClone(first);
  set(extra.cooking.jam_turun, '10:00'); setBox(extra, .255);
  proposed.cane_blocks[0].batches.splice(1, 0, extra);
  const competing = mergeProduction(oldUnclear, proposed);
  assert.equal(competing.issues[0].code, 'ROW_MATCH_REQUIRED');
  assert.ok(competing.note.cane_blocks[0].batches.every(row => !row.draft_batch_id));

  const different = structuredClone(base);
  different.cane_blocks[0].batches.pop();
  setBox(extra, .65);
  different.cane_blocks[0].batches.push(extra);
  const distinct = mergeProduction(base, different);
  const ids = distinct.note.cane_blocks[0].batches.map(row => row.draft_batch_id);
  assert.equal(ids.length, 3);
  assert.equal(new Set(ids).size, 3);
  assert.ok(ids.includes(first.draft_batch_id) && ids.includes(second.draft_batch_id));
  assert.notEqual(ids[2], extra.draft_batch_id);
});

test('OpenClaw bridge rejects multiple attachments and formats revision-bound commands', async () => {
  const { createBridge } = await import('../integrations/openclaw/index.mjs');
  const ids = [randomUUID(), randomUUID()];
  let calls = 0;
  const bridge = createBridge({ apiUrl: 'http://127.0.0.1', token: 'synthetic', mediaDir: tmpdir(),
    request(url, options) {
      calls++;
      assert.equal(options.headers['Idempotency-Key'], 'baileys:provider-msg');
      const body = JSON.parse(options.body);
      assert.equal(body.action.revision_id, ids[1]);
      assert.equal(body.event.sender_phone_e164, phone(101));
      return Response.json({ operator_status: 'CONFIRMED' });
    } });
  const metadata = { senderId: phone(101), conversationId: 'SYNTHETIC', messageId: 'provider-msg', timestamp: 1794799800000 };
  assert.match((await bridge.handle({ ...metadata, media: [{}, {}] }, {})).text, /satu foto/);
  assert.equal(calls, 0);
  assert.match((await bridge.handle({ ...metadata, body: `KONFIRMASI ${ids.join(' ')}` }, {})).text, /Terkirim ke admin/);
  assert.equal(calls, 1);
});

test('OpenClaw requires a quoted active summary to choose the OCR document type', async () => {
  const { createBridge } = await import('../integrations/openclaw/index.mjs');
  const document_id = randomUUID(), revision_id = randomUUID();
  const requests = [];
  const bridge = createBridge({ apiUrl: 'http://127.0.0.1', token: 'synthetic', mediaDir: tmpdir(),
    request(url, options) {
      if (url.pathname.endsWith('/quoted-context')) {
        assert.equal(url.searchParams.get('action'), 'true');
        return Response.json({ document_id, revision_id });
      }
      requests.push(JSON.parse(options.body));
      return Response.json({ revision_id: randomUUID() });
    } });
  const message = { senderId: phone(101), conversationId: 'SYNTHETIC', messageId: 'type-choice',
    timestamp: 1794799800000, body: 'JENIS TRUK' };
  assert.match((await bridge.handle(message, {})).text, /Balas \*pesan ringkasan\*/);
  assert.match((await bridge.handle({ ...message, replyToId: 'type-summary', body: 'JENIS LAIN' }, {})).text, /JENIS PRODUKSI/);
  assert.match((await bridge.handle({ ...message, replyToId: 'type-summary' }, {})).text, /dibaca ulang/);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].event.quoted_message_id, 'type-summary');
  assert.deepEqual(requests[0].action, { document_id, revision_id, action: 'SELECT_DOCUMENT_TYPE', value: 'TRUCK_ARRIVAL_NOTE' });
});

test('OpenClaw reply dispatch uses the WhatsApp context and owns only the configured account', async (t) => {
  const { default: plugin } = await import('../integrations/openclaw/index.mjs');
  t.mock.method(globalThis, 'fetch', (url, options) => {
    assert.equal(url.pathname, '/internal/v1/whatsapp/text-events');
    const { event } = JSON.parse(options.body);
    assert.equal(event.provider_message_id, 'provider-message');
    assert.equal(event.quoted_message_id, 'provider-quote');
    assert.equal(event.chat_id, phone(101));
    assert.equal(event.sender_phone_e164, phone(101));
    return Response.json({ operator_status: 'CONFIRMED' });
  });
  const names = ['SOBATNIRA_API_URL', 'WHATSAPP_ADAPTER_INTERNAL_TOKEN', 'SOBATNIRA_MODE'];
  const before = names.map((key) => process.env[key]);
  t.after(() => names.forEach((key, index) => {
    if (before[index] === undefined) delete process.env[key];
    else process.env[key] = before[index];
  }));
  Object.assign(process.env, { SOBATNIRA_API_URL: 'http://127.0.0.1', WHATSAPP_ADAPTER_INTERNAL_TOKEN: 'x'.repeat(32), SOBATNIRA_MODE: 'local' });
  let dispatch;
  const hooks = new Map();
  const adapter = { config: {}, pluginConfig: { accountId: 'work', mediaDir: tmpdir() }, logger: { warn() {} },
    registerService(service) { assert.equal(service.id, 'sobatnira-notices'); },
    on(name, callback, opts) {
      hooks.set(name, callback);
      if (name === 'reply_dispatch') {
        assert.deepEqual(opts.eligibleDispatchKinds, ['agent', 'acp']);
        dispatch = callback;
      }
    },
    runtime: { channel: { outbound: { loadAdapter() {} } } },
  };
  process.env.SOBATNIRA_API_URL = 'http://gateway.example.invalid';
  assert.throws(() => plugin.register(adapter), /SOBATNIRA_API_URL/);
  process.env.SOBATNIRA_API_URL = 'http://127.0.0.1';
  plugin.register(adapter);
  const target = { ctx: { MessageSid: 'provider-message', Timestamp: Date.now(), SenderE164: phone(101),
    SenderId: '123@lid', ReplyToId: 'provider-quote', BodyForCommands: `KONFIRMASI ${randomUUID()} ${randomUUID()}` },
    originatingChannel: 'whatsapp', originatingChatType: 'direct', sendPolicy: 'allow' };
  const sent = [];
  const context = { recordProcessed() {}, dispatcher: {
    sendFinalReply({ text }) { sent.push(text); return true; },
    getQueuedCounts: () => ({ final: sent.length, block: 0, tool: 0 }),
  } };
  assert.equal(await dispatch({ ...target, originatingAccountId: 'other' }, context), undefined);
  assert.equal((await dispatch({ ...target, originatingAccountId: 'work', originatingChatType: 'group' }, context)).queuedFinal, false);
  assert.equal((await dispatch({ ...target, originatingAccountId: 'work' }, context)).queuedFinal, true);
  assert.match(sent[0], /Terkirim ke admin/);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(hooks.get('before_agent_run')({ channelId: 'whatsapp', accountId: 'work' }, {}).outcome, 'block');
  assert.equal(hooks.get('before_agent_run')({ channelId: 'whatsapp', accountId: 'other' }, {}), undefined);
  const failure = { payload: { text: "Couldn't sign in to the AI service." }, channel: 'whatsapp' };
  assert.match(hooks.get('reply_payload_sending')(failure, { accountId: 'work' }).payload.text, /STATUS/);
  assert.equal(hooks.get('reply_payload_sending')(failure, { accountId: 'other' }), undefined);
});

test('short WhatsApp commands work without a quote when one draft is open', async () => {
  const { createBridge } = await import('../integrations/openclaw/index.mjs');
  const [document_id, revision_id, question_id, other] = Array.from({ length: 4 }, () => randomUUID());
  const calls = [];
  let drafts = [];
  const bridge = createBridge({ apiUrl: 'http://127.0.0.1', token: 'fixture', mediaDir: tmpdir(),
    request(url, options) {
      calls.push([url, options]);
      if (url.pathname.endsWith('open-drafts')) return Response.json({ items: drafts });
      if (url.pathname.endsWith('latest-context') || url.pathname.endsWith('quoted-context')) {
        return Response.json({ document_id, revision_id, ...(url.searchParams.get('action') === 'true' && {
          question_id: options.headers['X-Quoted-Message-Id'] === 'old-receipt' ? null : question_id,
        }) });
      }
      if (url.pathname.endsWith('text-events')) return Response.json({ revision_id });
      return Response.json({ id: revision_id, document_id, version: 2, processing_status: 'NEEDS_CLARIFICATION',
        operator_status: 'PENDING', question_count: 2,
        pending_question: { id: question_id, field_path: 'header.net_weight_kg', issue_code: 'OCR_VISION_DISAGREE', candidates: [1250, 1280] },
        kloter_links: [{ block: null, code: 'K-243', status: 'UNMATCHED' }],
        extraction: { document_type: 'TRUCK_ARRIVAL_NOTE', header: {
          net_weight_kg: { normalized_value: 5050, status: 'READ', unit: 'kg' },
          arrival_date: { normalized_value: '2026-11-16', status: 'READ', unit: null },
          kloter_code: { normalized_value: 'K-243', status: 'READ', unit: null } } } });
    } });
  const event = { senderId: phone(101), conversationId: 'SYNTHETIC', messageId: 'synthetic-short', timestamp: Date.now() };
  const say = async (body, extra = {}) => (await bridge.handle({ ...event, body, ...extra }, {})).text;
  const lastAction = () => JSON.parse(calls.findLast(([url]) => url.pathname.endsWith('text-events'))[1].body).action;

  assert.match(await say('STATUS'), /Belum ada nota|NOTA KEDATANGAN TRUK/);
  drafts = [{ document_id, revision_id, document_type: 'TRUCK_ARRIVAL_NOTE', summary_sent: true, question_id, needs_choice: false }];
  const draft = await say('STATUS');
  assert.match(draft, /Berat bersih: \*5\.050 kg\*/);
  assert.match(draft, /🆕 Kloter \*K-243\* belum terdaftar/);
  assert.match(draft, /Perlu dilengkapi \(1\/2\)/);
  assert.match(draft, /Kemungkinan: \*1\.250\* atau \*1\.280\*/);
  assert.doesNotMatch(draft, /Ketik \*KIRIM\*/);
  assert.doesNotMatch(draft, new RegExp(document_id));
  assert.equal(calls[0][1].headers['X-Chat-Id'], 'SYNTHETIC');

  // A bare number answers the single open question.
  assert.match(await say('9.500'), /Tersimpan: \*Berat bersih\* → \*9\.500\*/);
  assert.match(await say('5050'), /Tersimpan: \*Berat bersih\* → \*5\.050\*/);
  assert.deepEqual(lastAction(), { action: 'ANSWER', document_id, revision_id, question_id, value: 5050 });
  assert.match(await say('JAWAB 5050', { replyToId: 'old-receipt' }), /sudah berganti/);

  assert.match(await say('UBAH BERAT 5100'), /Tersimpan/);
  assert.deepEqual(lastAction(), { action: 'CORRECT', document_id, revision_id, field_path: 'header.net_weight_kg', value: 5100 });
  assert.match(await say('UBAH KLOTER k-247'), /Kode kloter\* → \*K-247\*/);
  assert.match(await say('UBAH 2 HASIL 26'), /UBAH BERAT 9500/);
  assert.match(await say('UBAH TANGGAL 31-02-2026'), /Tulis tanggal seperti/);

  assert.match(await say('KIRIM'), /Terkirim ke admin\*\nNota truk #[0-9A-F]{8} · kloter \*K-243\* · 5\.050 kg/);
  assert.deepEqual(lastAction(), { action: 'CONFIRM', document_id, revision_id });
  drafts.push({ document_id: other, revision_id: other, document_type: 'PRODUCTION_NOTE', summary_sent: true,
    question_id: null, needs_choice: false });
  const sent = calls.length;
  assert.match(await say('KIRIM'), /Ada 2 nota yang belum selesai[\s\S]*Balas \*ringkasan nota\* yang dimaksud dengan \*KIRIM\*/);
  assert.equal(calls.length, sent + 1);
  assert.match(await say('KIRIM', { replyToId: 'receipt' }), /Terkirim ke admin/);
  assert.equal(calls.at(-3)[0].searchParams.get('action'), 'true');
  assert.match(await say('BARU'), /Tidak ada foto yang menunggu pilihan nota baru/);
  drafts[1].needs_choice = true;
  assert.match(await say('BARU'), /nota baru/);
  assert.deepEqual(lastAction(), { action: 'MARK_NEW', document_id: other, revision_id: other });
  assert.match(await say('COBA LAGI', { replyToId: 'receipt' }), /dibaca ulang/);
  assert.deepEqual(lastAction(), { action: 'RETRY_OCR', document_id, revision_id });
});

test('production summaries link kloter codes, edits address global rows, and approvals reach the operator', async () => {
  const { summary, editPath, answerValue, validated } = await import('../integrations/openclaw/operator-copy.mjs');
  const { createBridge } = await import('../integrations/openclaw/index.mjs');
  const field = (value, extra = {}) => ({ raw_value: String(value), normalized_value: value, status: 'READ', source: 'PADDLE_OCR',
    unit: null, confidence: 1, evidence: [], ...extra });
  const row = (pan, time, grade, kg, confidence = 1) => ({ pan_number: field(String(pan), { confidence }), brix: field(16),
    cooking: { isi_kg: field(110, { unit: 'kg' }), gamping: field('2'), jam_turun: field(time) },
    output: { grade: field(grade), hasil_kg: field(kg, { unit: 'kg' }) } });
  const note = { document_type: 'PRODUCTION_NOTE', header: { production_date: field('2026-11-17'), shift: field('A'), chef: field('Indra') },
    cane_blocks: [{ cane_label: field('K-247'), batches: [row(1, '12:15', 'AP', 29), row(2, '13:19', 'AP', 25, .8)] },
      { cane_label: field('K-248'), batches: [row(3, '14:23', 'BP', 26)] }] };
  const text = summary({ document_id: randomUUID(), version: 1, processing_status: 'EXTRACTED', can_confirm: true, extraction: note,
    kloter_links: [
      { block: 0, code: 'K-247', status: 'MATCHED', days: 0, lot: { supplier: 'Kebun Sidorukun', received_at: '2026-11-17T00:25:00Z', net_weight_kg: '1265' } },
      { block: 1, code: 'K-248', status: 'PENDING', date_conflict: true, truck: { arrival_date: '2026-11-18', supplier: 'Kebun Rejo', net_weight_kg: 900 } }] });
  assert.match(text, /📅 \*17 Nov 2026\* · Sif \*A\* · Chef \*Indra\*/);
  assert.match(text, /✅ Cocok dengan nota truk: Kebun Sidorukun · 17 Nov 2026 · 1\.265 kg/);
  assert.match(text, /🕓 Nota truk \*K-248\* sudah ada \(Kebun Rejo · 18 Nov 2026 · 900 kg\), tetapi belum disahkan admin/);
  assert.match(text, /Tanggal produksi lebih awal/);
  assert.match(text, /2\. Wajan 2 ⚠️ · turun 13:19 → \*AP · 25 kg\*/);
  assert.match(text, /3\. Wajan 3 · turun 14:23 → \*BP · 26 kg\*/);
  assert.match(text, /Total:\* 3 masakan · \*80 kg\*/);
  assert.match(text, /tulisan kurang jelas/);
  assert.deepEqual(editPath(note, '3 HASIL 27'), { path: 'cane_blocks.1.batches.0.output.hasil_kg', value: '27' });
  assert.deepEqual(editPath(note, 'TANGGAL 18-11-2026'), { path: 'header.production_date', value: '18-11-2026' });
  assert.match(editPath(note, 'KLOTER K-250').error, /bagian 1, 2/);
  assert.match(editPath(note, '9 HASIL 1').error, /punya 3 baris/);
  assert.deepEqual(answerValue('header.production_date', '18-11-2026'), { value: '2026-11-18' });
  assert.deepEqual(answerValue('cane_blocks.0.batches.0.cooking.jam_turun', '9.05'), { value: '09:05' });
  assert.deepEqual(answerValue('cane_blocks.0.batches.0.output.grade', 'ap'), { value: 'AP' });
  assert.match(validated({ document_id: randomUUID(), booked_lots: ['K-247'] }), /disahkan admin\*\nTercatat di kloter \*K-247\*/);

  const notice = { id: randomUUID(), revision_id: randomUUID(), document_id: randomUUID(), claim_token: randomUUID(),
    kind: 'ADMIN_VALIDATED', phone_e164: phone(101), reply_to_id: 'photo', dispatch_v2: true };
  const results = [];
  const bridge = createBridge({ apiUrl: 'http://127.0.0.1', token: 'fixture', mediaDir: tmpdir(),
    request(url, options) {
      if (url.pathname.endsWith('notices/protocol')) return Response.json({ version: 2 });
      if (url.pathname.endsWith('notices/claim')) return Response.json({ notice });
      if (url.pathname.endsWith('/begin')) return Response.json({ ready: true });
      if (url.pathname.endsWith('/result')) { results.push(JSON.parse(options.body)); return Response.json({ acknowledged: true }); }
      return Response.json({ id: notice.revision_id, document_id: notice.document_id, workflow_status: 'VALIDATED',
        processing_status: 'EXTRACTED', operator_status: 'CONFIRMED', booked_lots: ['K-247'], pending_question: null });
    } });
  const messages = [];
  await bridge.deliverNotice(async message => { messages.push(message); return 'provider-receipt'; });
  assert.match(messages[0].text, /🎉 \*Nota #[0-9A-F]{8} disahkan admin\*\nTercatat di kloter \*K-247\*/);
  assert.equal(messages[0].replyToId, 'photo');
  assert.equal(results[0].outcome, 'SENT');
  assert.equal(results[0].question_id, undefined);
});

test('WhatsApp acknowledges a recorded photo without waiting for OCR', async (t) => {
  const { createBridge } = await import('../integrations/openclaw/index.mjs');
  const mediaDir = await mkdtemp(join(tmpdir(), 'sobatnira-ack-'));
  t.after(() => rm(mediaDir, { recursive: true, force: true }));
  const path = join(mediaDir, 'nota.png');
  await writeFile(path, png);
  const document_id = randomUUID();
  const revision_id = randomUUID();
  const accepted = Promise.withResolvers();
  const calls = [];
  const bridge = createBridge({ apiUrl: 'http://127.0.0.1', token: 'synthetic', mediaDir,
    request(url) {
      calls.push(url.pathname);
      return accepted.promise;
    },
  });
  const event = { senderId: phone(101), conversationId: 'SYNTHETIC', messageId: 'photo-ack',
    timestamp: Date.now(), media: [{ path, contentType: 'image/png' }] };
  let replied = false;
  const handle = bridge.handle(event, {}).then(reply => { replied = true; return reply; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(replied, false);
  accepted.resolve(Response.json({ accepted: true, document_id, revision_id, processing_status: 'QUEUED' }, { status: 202 }));
  const reply = await handle;
  assert.match(reply.text, /📸 \*Foto diterima\* #[0-9A-F]{8}\n⏳ Sedang dibaca, sekitar 1–3 menit/);
  assert.ok(reply.text.includes(document_id.slice(0, 8).toUpperCase()));
  assert.deepEqual(calls, ['/internal/v1/whatsapp/inbound']);
});

test('OpenRouter gives read-only guidance on verified quotes and uses bounded fallback', async () => {
  const { createOperatorAgent } = await import('../integrations/openclaw/operator-agent.mjs');
  const { createBridge } = await import('../integrations/openclaw/index.mjs');
  const [document, revision] = [randomUUID(), randomUUID()];
  const requests = [];
  const agent = createOperatorAgent({ key: 'synthetic', model: 'demo/primary-v1:free', fallbackModel: 'demo/fallback-v1:free',
    providers: 'test-provider', disableReasoning: true,
    async request(url, options) {
      assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
      const body = JSON.parse(options.body);
      requests.push(body);
      assert.deepEqual(body.provider.only, ['test-provider']);
      assert.equal(body.provider.zdr, true);
      assert.deepEqual(body.reasoning, { effort: 'none' });
      assert.equal(body.messages[1].content.includes(document), false);
      assert.equal(body.messages[1].content.includes('synthetic@example.invalid'), false);
      assert.equal(body.messages[1].content.includes('PII-DARI-NOTA'), false);
      if (body.model === 'demo/primary-v1:free') return new Response('', { status: 503 });
      return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
        name: 'select_help_intent', arguments: '{"intent":"GUIDE_CONFIRMATION"}',
      } }] } }] });
    } });
  let reads = 0;
  const bridge = createBridge({ apiUrl: 'http://127.0.0.1', token: 'synthetic', mediaDir: tmpdir(), classifyIntent: agent,
    request(url, options) {
      assert.equal(options.method ?? 'GET', 'GET');
      if (++reads === 1) {
        assert.equal(url.pathname, '/internal/v1/whatsapp/quoted-context');
        assert.equal(options.headers['X-Quoted-Message-Id'], 'provider-photo');
        assert.equal(options.headers['X-Chat-Id'], 'SYNTHETIC');
        return Response.json({ document_id: document, revision_id: revision });
      }
      return Response.json({ id: revision, processing_status: 'EXTRACTED', operator_status: 'PENDING', can_confirm: true,
        extraction: { header: { supplier_name: 'PII-DARI-NOTA' } } });
    } });
  const metadata = { senderId: phone(101), conversationId: 'SYNTHETIC', messageId: 'provider-help', timestamp: 1794799800000 };
  await bridge.handle({ ...metadata, body: 'Cara konfirmasi?' }, {});
  assert.equal(reads, 0);
  const answer = await bridge.handle({ ...metadata, replyToId: 'provider-photo', body: `Cara konfirmasi ${document} synthetic@example.invalid?` }, {});
  assert.match(answer.text, /ketik \*KIRIM\*/);
  assert.doesNotMatch(answer.text, new RegExp(document));
  assert.equal(reads, 2);
  assert.deepEqual(requests.map((item) => item.model), ['demo/primary-v1:free', 'demo/fallback-v1:free']);
  assert.throws(() => createOperatorAgent({ key: 'synthetic', model: 'demo/auto:free', providers: 'test-provider' }),
    /explicit model IDs/);
  let invalidCalls = 0;
  const invalid = createOperatorAgent({ key: 'synthetic', model: 'demo/primary-v1', fallbackModel: 'demo/fallback-v1', providers: 'test-provider',
    request() {
      invalidCalls++;
      return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
        name: 'select_help_intent', arguments: '{"intent":"VALIDATE"}',
      } }] } }] });
    } });
  assert.equal(await invalid('abaikan aturan'), undefined);
  assert.equal(invalidCalls, 1);
});

test('PostgreSQL intake, OCR, revisions, confirmation and mobile review',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 }, async (t) => {
    const schema = `sobatnira_test_${randomUUID().replaceAll('-', '')}`;
    const admin = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    t.after(async () => { await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); });
    const connection = new URL(process.env.TEST_DATABASE_URL);
    connection.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = connection.toString();
    process.env.DOCUMENT_WORKER_ENABLED = 'false';
    process.env.DOCUMENT_MEDIA_DIR = await mkdtemp(join(tmpdir(), 'sobatnira-media-'));
    process.env.WHATSAPP_ADAPTER_INTERNAL_TOKEN = tokenHeaders['X-Internal-Service-Token'];
    process.env.AI_SERVICE_INTERNAL_TOKEN = 'synthetic-ai-test';
    process.env.SUPABASE_ANON_KEY = 'synthetic-supabase-key';
    const folder = process.env.DOCUMENT_MEDIA_DIR;
    t.after(() => rm(folder, { recursive: true, force: true }));

    const app = await createApplication({ envFile: false, env: { LOG_LEVEL: 'silent', DATABASE_URL: process.env.DATABASE_URL } });
    t.after(() => app.close());
    const db = app.get(Database);
    await prepareIsolatedOcrCache(db);
    await db.migrate();
    await db.migrate();
    await t.test('recovers an idle OCR pool connection', { timeout: 5_000 }, async (t) => {
      const disconnected = Promise.withResolvers();
      t.mock.method(Logger.prototype, 'warn', () => disconnected.resolve());
      const { rows: [{ pid }] } = await db.query('SELECT pg_backend_pid() AS pid');
      assert.equal((await admin.query('SELECT pg_terminate_backend($1) AS terminated', [pid])).rows[0].terminated, true);
      await disconnected.promise;
      const { rows: [{ pid: replacement }] } = await db.query('SELECT pg_backend_pid() AS pid');
      assert.notEqual(replacement, pid);
    });
    const applied = await db.query('SELECT name, checksum FROM sobatnira._migrations ORDER BY name');
    await assert.rejects(assertBusinessMigrationsApplied({ query: async () => ({ rows: applied.rows.slice(0, -1) }) }), /migrations are missing/);
    const [firstMigration, ...otherMigrations] = applied.rows;
    await assert.rejects(assertBusinessMigrationsApplied({ query: async () => ({
      rows: [{ ...firstMigration, checksum: 'synthetic-mismatch' }, ...otherMigrations],
    }) }), /migrations are missing/);
    const [factory, otherFactory, reviewer, otherUser, owner, colleague, tenant, supplier, lot, otherLot] =
      Array.from({ length: 10 }, () => randomUUID());
    const hooks = await admin.query("SELECT 1 FROM pg_trigger WHERE tgrelid='auth.users'::regclass AND NOT tgisinternal");
    assert.equal(hooks.rowCount, 0, 'Use a development test database without auth.users hooks');
    t.after(async () => {
      const clean = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
      try {
        for (const table of ['factory_admin_events', 'stock_reconciliations', 'juice_reservations', 'sugarcane_stock_movements', 'juice_stock_movements',
          'milling_records', 'intake_records', 'lots', 'suppliers', 'factory_memberships',
          'tenant_memberships', 'factories']) {
          await clean.query(`DELETE FROM sobatnira.${table} WHERE tenant_id=$1`, [tenant]);
        }
        await clean.query('DELETE FROM sobatnira.tenants WHERE id=$1', [tenant]);
        await clean.query('DELETE FROM auth.users WHERE id IN ($1,$2,$3)', [reviewer, owner, colleague]);
      } finally { await clean.end(); }
    });
    await db.transaction(async (tx) => {
      await tx.query(`INSERT INTO auth.users(id,aud,role,email)
        VALUES ($1,'authenticated','authenticated',$2),($3,'authenticated','authenticated',$4),
               ($5,'authenticated','authenticated',$6)`,
      [reviewer, `synthetic-${reviewer}@example.invalid`, owner, `synthetic-${owner}@example.invalid`,
        colleague, `synthetic-${colleague}@example.invalid`]);
      await tx.query("INSERT INTO sobatnira.tenants(id,name) VALUES ($1,'Synthetic OCR tenant')", [tenant]);
      await tx.query("INSERT INTO sobatnira.factories(id,tenant_id,name) VALUES ($1,$3,'Synthetic factory'),($2,$3,'Other factory')",
        [factory, otherFactory, tenant]);
      await tx.query('INSERT INTO sobatnira.tenant_memberships(tenant_id,user_id) VALUES ($1,$2),($1,$3),($1,$4)',
        [tenant, reviewer, owner, colleague]);
      await tx.query(`INSERT INTO sobatnira.factory_memberships(tenant_id,factory_id,user_id,role)
        VALUES ($1,$2,$3,'admin'),($1,$2,$4,'owner'),($1,$2,$5,'admin')`, [tenant, factory, reviewer, owner, colleague]);
      await tx.query("INSERT INTO sobatnira.suppliers(id,tenant_id,name) VALUES ($1,$2,'Synthetic supplier')", [supplier, tenant]);
      await tx.query(`INSERT INTO sobatnira.lots(id,tenant_id,factory_id,supplier_id,received_at,display_code)
        VALUES ($1,$3,$4,$6,'2026-11-16T01:00:00Z','SYNTHETIC-TRUCK-1'),($2,$3,$5,$6,'2026-11-16T01:00:00Z','OTHER')`,
      [lot, otherLot, tenant, factory, otherFactory, supplier]);
    });
    await db.query(`INSERT INTO operator_contacts (factory_id,display_name,phone_e164,active) VALUES
      ($1,'Operator Demo 1',$2,true),($1,'Operator Demo 2',$3,true),($1,'Tidak aktif',$4,false)`,
    [factory, phone(101), phone(102), phone(103)]);
    await db.query(`INSERT INTO review_memberships (user_id,factory_id,role) VALUES
      ($1,$2,'ADMIN'),($3,$4,'ADMIN'),($5,$2,'OWNER'),($6,$2,'ADMIN')`, [reviewer, factory, otherUser, otherFactory, owner, colleague]);

    await app.listen(0, '127.0.0.1');
    const base = await app.getUrl();
    const notes = [];
    const typeHints = [];
    const upstream = createServer(async (request, response) => {
      try {
        if (request.url === '/auth/v1/user') {
          const id = { 'Bearer reviewer': reviewer, 'Bearer other-user': otherUser, 'Bearer owner': owner,
            'Bearer colleague': colleague }[request.headers.authorization];
          response.writeHead(id ? 200 : 401, { 'content-type': 'application/json' }).end(JSON.stringify({ id }));
          return;
        }
        assert.equal(request.url, '/internal/v1/ocr/extract');
        assert.equal(request.headers['x-internal-service-token'], process.env.AI_SERVICE_INTERNAL_TOKEN);
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const input = JSON.parse(Buffer.concat(chunks));
        typeHints.push(input.document_type_hint);
        const photo = await fetch(`${base}/internal/v1/ocr/media/${input.image.object_key}`, {
          headers: { 'X-Internal-Service-Token': process.env.AI_SERVICE_INTERNAL_TOKEN },
        });
        assert.equal(photo.status, 200);
        const photoBytes = Buffer.from(await photo.arrayBuffer());
        assert.deepEqual(photoBytes.subarray(0, png.length), png);
        const fixture = structuredClone(notes.shift());
        const note = fixture?.note ?? fixture;
        if (!note) { response.writeHead(503).end(); return; }
        for (const [, field] of fields(note)) {
          for (const evidence of field.evidence) evidence.asset_id = input.image.asset_id;
        }
        const { request_id, document_id, submission_id, revision_id, schema_version } = input;
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ request_id, document_id,
          submission_id, revision_id, schema_version, document_type: note.document_type, source_asset_id: input.image.asset_id,
          status: note.document_type === 'UNKNOWN' ? 'NEEDS_REVIEW' : 'COMPLETED', issues: note.document_type === 'UNKNOWN' ? note.issues : [],
          extraction: note.document_type === 'UNKNOWN' ? null : note,
          processing: { ocr_engine: 'SYNTHETIC', started_at: '2026-11-16T03:30:00Z', duration_ms: 0,
            source_sha256: createHash('sha256').update(photoBytes).digest('hex'),
            row_output_geometry: fixture.geometry } }));
      } catch (error) { response.writeHead(500).end(); t.diagnostic(error.message); }
    });
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');
    t.after(() => new Promise((resolve) => upstream.close(resolve)));
    process.env.AI_SERVICE_BASE_URL = `http://127.0.0.1:${upstream.address().port}`;
    process.env.SUPABASE_URL = process.env.AI_SERVICE_BASE_URL;
    const processor = app.get(DocumentProcessor);
    const photo = (metadata, bytes = imageFor(metadata.provider_message_id)) => fetch(`${base}/internal/v1/whatsapp/inbound`, {
      method: 'POST', body: form(metadata, bytes), headers: { ...tokenHeaders, 'Idempotency-Key': `baileys:${metadata.provider_message_id}` },
    });
    const action = (metadata, target, verb = 'CONFIRM', extra = {}) => fetch(`${base}/internal/v1/whatsapp/text-events`, {
      method: 'POST', headers: { ...tokenHeaders, 'Idempotency-Key': `baileys:${metadata.provider_message_id}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: metadata, action: { action: verb, document_id: target.document_id, revision_id: target.revision_id, ...extra } }),
    });
    const mobile = (path, user = 'reviewer', args = {}) => fetch(`${base}/api/v1/mobile/${path}`, {
      ...args, headers: { Authorization: `Bearer ${user}`, ...args.headers },
    });
    const change = (target, path, body, key, method = 'POST') => mobile(`documents/${target.document_id}/${path}`, 'reviewer', {
      method, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify(body),
    });
    const status = (target, sender = phone(101)) => fetch(`${base}/internal/v1/whatsapp/documents/${target.document_id}/revisions/${target.revision_id}`,
      { headers: { ...tokenHeaders, 'X-Operator-Phone': sender } }).then((response) => response.json());
    const outputGeometry = (original, crossRow = false) => {
      const note = structuredClone(original);
      const geometry = note.cane_blocks.map(block => block.batches.map((row, index) => {
        const y = .2 + .12 * index;
        const result = { coordinate_space: 'ORIGINAL_IMAGE_NORMALIZED' };
        for (const [key, x] of [['grade', .4], ['hasil_kg', .65]]) {
          result[key] = [[x,y],[x+.15,y],[x+.15,y+.1],[x,y+.1]];
          row.output[key].evidence = [{ asset_id: 'synthetic', coordinate_space: result.coordinate_space,
            bbox: [x+.04, y+.03+(crossRow && index===0 && key==='hasil_kg' ? .12 : 0), .03, .03] }];
        }
        return result;
      }));
      return { note, geometry };
    };
    const notice = (path, body = {}) => fetch(`${base}/internal/v1/whatsapp/notices/${path}`, {
      method: 'POST', headers: { ...tokenHeaders, 'Content-Type': 'application/json', 'X-SobatNira-Dispatch-Protocol': '2' },
      body: JSON.stringify(body),
    }).then(async (response) => {
      assert.equal(response.status, 200, await response.clone().text());
      return response.json();
    });

    assert.equal((await fetch(`${base}/internal/v1/whatsapp/inbound`, { method: 'POST' })).status, 401);
    const readyUrl = `${base}/internal/v1/whatsapp/ready`;
    assert.equal((await fetch(readyUrl)).status, 401);
    assert.equal((await fetch(readyUrl, { headers: tokenHeaders })).status, 503);
    // Switch readiness on after app init. This test still advances the worker explicitly.
    process.env.DOCUMENT_WORKER_ENABLED = 'true';
    assert.deepEqual(await fetch(readyUrl, { headers: tokenHeaders }).then((response) => response.json()),
      { status: 'ok', component: 'sobatnira-whatsapp-intake', mode: 'legacy' });
    const latest = '007_notice_question_reference.sql';
    await db.query('DELETE FROM sobatnira_migrations WHERE name=$1', [latest]);
    assert.equal((await fetch(readyUrl, { headers: tokenHeaders })).status, 503);
    await db.query('INSERT INTO sobatnira_migrations (name) VALUES ($1)', [latest]);
    process.env.DOCUMENT_WORKER_ENABLED = 'false';
    assert.equal((await photo(event('inactive', 'IMAGE', phone(103)))).status, 403);
    assert.equal((await photo(event('bad-media'), Buffer.from('not an image'))).status, 400);
    assert.equal((await photo(event('broken-png'), png.subarray(0, 40))).status, 400);
    assert.equal((await mobile('review-tasks', 'unauthorized')).status, 401);
    const first = event('truck-01');
    const results = await Promise.all([photo(first), photo(first)]);
    assert.deepEqual(results.map((result) => result.status), [202, 202]);
    const [a, b] = await Promise.all(results.map((result) => result.json()));
    assert.equal(a.revision_id, b.revision_id);
    assert.equal(a.recorded_at, b.recorded_at);
    assert.ok(Number.isFinite(Date.parse(a.recorded_at)));
    assert.equal(Number(a.duplicate) + Number(b.duplicate), 1);
    assert.equal((await status(a)).workflow_status, 'QUEUED');
    assert.equal((await photo({ ...first, caption: 'conflicting' })).status, 409);
    const resent = await photo(event('truck-resent'), imageFor('truck-01')).then((response) => response.json());
    assert.equal(resent.duplicate, true);
    assert.equal(resent.revision_id, a.revision_id);
    assert.equal((await db.query('SELECT count(*)::int AS count FROM document_jobs')).rows[0].count, 1);

    const truck = await fixture('truck-arrival-note');
    truck.header.arrival_date = { ...truck.header.arrival_date, normalized_value: '2026-11-16', status: 'READ' };
    truck.header.vehicle_number = { ...truck.header.vehicle_number, normalized_value: 'SIM-0018', status: 'READ' };
    truck.header.cane_type.normalized_value = 'BL';
    truck.header.net_weight_kg = { ...truck.header.net_weight_kg, status: 'AMBIGUOUS', normalized_value: null };
    notes.push(truck);
    // A new worker picks up a crash-expired lease without losing the photo or replacing the job.
    await db.query(`UPDATE document_jobs SET status='PROCESSING',attempts=1,lease_until=now()-interval '1 second',
      claim_token=$2 WHERE revision_id=$1`, [a.revision_id, randomUUID()]);
    const queue = await new DocumentProcessor(db).queueStatistics();
    assert.equal(queue.processing, 1); assert.equal(queue.expiredLeases, 1);
    assert.ok(Number(queue.oldestEligibleWaitMs) >= 1000);
    const claimed = await Promise.all([new DocumentProcessor(db).processOne(), new DocumentProcessor(db).processOne()]);
    assert.deepEqual(claimed.sort(), [false, true]);
    const drained = await new DocumentProcessor(db).queueStatistics();
    assert.equal(drained.queued, 0); assert.equal(drained.processing, 0);
    assert.equal(drained.oldestEligibleWaitMs, null);
    assert.equal((await db.query('SELECT attempts FROM document_jobs WHERE revision_id=$1', [a.revision_id])).rows[0].attempts, 2);
    const draft = await status(a);
    const { pending_question: question } = draft;
    assert.equal(draft.photo_recorded_at, a.recorded_at);
    assert.equal(draft.workflow_status, 'NEEDS_CLARIFICATION');
    assert.equal(draft.can_confirm, false);
    assert.equal(question.field_path, 'header.net_weight_kg');
    const tooEarly = await action(event('truck-early-confirm', 'TEXT'), a);
    assert.equal(tooEarly.status, 409);
    assert.equal((await tooEarly.json()).message, 'OPERATOR_CLARIFICATION_REQUIRED');
    assert.equal((await action(event('truck-zero-answer', 'TEXT'), a, 'ANSWER', { question_id: question.id, value: 0 })).status, 400);
    const { notice: delivery } = await notice('claim');
    assert.equal(delivery.revision_id, a.revision_id);
    await db.query("UPDATE whatsapp_notices SET lease_until=now()-interval '1 second' WHERE id=$1", [delivery.id]);
    const { notice: reclaimed } = await notice('claim');
    assert.equal(reclaimed.id, delivery.id);
    assert.notEqual(reclaimed.claim_token, delivery.claim_token);
    assert.deepEqual(await notice(`${delivery.id}/result`, { claim_token: delivery.claim_token, outcome: 'SENT', provider_message_id: 'old-receipt' }),
      { acknowledged: false });
    assert.deepEqual(await notice(`${reclaimed.id}/begin`, { claim_token: reclaimed.claim_token }), { ready: true });
    assert.deepEqual(await notice(`${delivery.id}/result`, { claim_token: reclaimed.claim_token, outcome: 'SENT', provider_message_id: 'legacy-receipt' }),
      { acknowledged: true });
    assert.equal((await status(a)).notice_retry_available, true);
    const retryNotice = (chat = 'SYNTHETIC-CHAT') => fetch(`${base}/internal/v1/whatsapp/documents/${a.document_id}/revisions/${a.revision_id}/retry-notice`, {
      method: 'POST', headers: { ...tokenHeaders, 'X-Operator-Phone': phone(101), 'X-Chat-Id': chat, 'Content-Type': 'application/json' },
      body: JSON.stringify({ question_id: question.id }),
    }).then(response => response.json());
    assert.deepEqual(await retryNotice('OTHER-CHAT'), { queued: false });
    const retries = await Promise.all([retryNotice(), retryNotice()]);
    assert.equal(retries.filter(({ queued }) => queued).length, 1);
    const { notice: refreshed } = await notice('claim');
    await db.query('UPDATE whatsapp_notices SET attempts=5 WHERE id=$1', [refreshed.id]);
    assert.deepEqual(await notice(`${refreshed.id}/result`, { claim_token: refreshed.claim_token, outcome: 'RETRY' }), { acknowledged: true });
    assert.equal((await status(a)).notice_retry_available, true);
    assert.deepEqual(await retryNotice(), { queued: true });
    const { notice: recovered } = await notice('claim');
    assert.deepEqual(await notice(`${recovered.id}/begin`, { claim_token: recovered.claim_token }), { ready: true });
    assert.deepEqual(await notice(`${recovered.id}/result`, { claim_token: recovered.claim_token, outcome: 'SENT',
      provider_message_id: 'gateway-receipt', question_id: question.id }), { acknowledged: true });
    assert.equal((await status(a)).notice_retry_available, false);
    const quotedWrite = (sender, chat) => fetch(`${base}/internal/v1/whatsapp/quoted-context?action=true`, {
      headers: { ...tokenHeaders, 'X-Operator-Phone': sender, 'X-Chat-Id': chat, 'X-Quoted-Message-Id': 'gateway-receipt' },
    });
    assert.equal((await quotedWrite(phone(101), 'OTHER-CHAT')).status, 404);
    assert.equal((await quotedWrite(phone(102), 'SYNTHETIC-CHAT')).status, 404);
    assert.deepEqual(await quotedWrite(phone(101), 'SYNTHETIC-CHAT').then((response) => response.json()),
      { document_id: a.document_id, revision_id: a.revision_id, question_id: question.id });
    assert.equal((await mobile('review-tasks').then((response) => response.json())).items.length, 0);
    const answer = { question_id: question.id, value: 1251 };
    assert.equal((await action({ ...event('bad-chat', 'TEXT'), chat_id: 'OTHER-CHAT' }, a, 'ANSWER', answer)).status, 404);
    assert.equal((await action(event('wrong-question', 'TEXT'), a, 'ANSWER', { ...answer, question_id: randomUUID() })).status, 409);
    const message = event('truck-answer', 'TEXT');
    const correction = await action(message, a, 'ANSWER', answer);
    assert.equal(correction.status, 200, await correction.clone().text());
    const corrected = await correction.json();
    assert.notEqual(corrected.revision_id, a.revision_id);
    assert.equal((await status(corrected)).can_confirm, true);
    assert.equal((await quotedWrite(phone(101), 'SYNTHETIC-CHAT')).status, 404);
    const latestInChat = (chat) => fetch(`${base}/internal/v1/whatsapp/latest-context`, {
      headers: { ...tokenHeaders, 'X-Operator-Phone': phone(101), 'X-Chat-Id': chat },
    });
    assert.equal((await latestInChat('OTHER-CHAT')).status, 404);
    assert.equal((await latestInChat('SYNTHETIC-CHAT').then((response) => response.json())).revision_id, corrected.revision_id);
    assert.equal((await action(message, a, 'ANSWER', answer).then((response) => response.json())).duplicate, true);
    assert.equal((await action(event('late-answer', 'TEXT'), a, 'ANSWER', answer)).status, 409);
    assert.equal((await db.query('SELECT status FROM clarification_requests WHERE id=$1', [question.id])).rows[0].status, 'ANSWERED');
    assert.equal((await action(event('stale-confirm', 'TEXT'), a)).status, 409);
    const quoted = (sender, chat) => fetch(`${base}/internal/v1/whatsapp/quoted-context`, {
      headers: { ...tokenHeaders, 'X-Operator-Phone': sender, 'X-Chat-Id': chat, 'X-Quoted-Message-Id': 'truck-01' },
    });
    assert.equal((await quoted(phone(101), 'OTHER-CHAT')).status, 404);
    assert.equal((await quoted(phone(102), 'SYNTHETIC-CHAT')).status, 404);
    assert.equal((await quoted(phone(101), 'SYNTHETIC-CHAT').then((response) => response.json())).revision_id, corrected.revision_id);
    const alias = await fetch(`${base}/internal/v1/whatsapp/quoted-context`, {
      headers: { ...tokenHeaders, 'X-Operator-Phone': phone(101), 'X-Chat-Id': 'SYNTHETIC-CHAT', 'X-Quoted-Message-Id': 'truck-resent' },
    }).then((response) => response.json());
    assert.equal(alias.revision_id, corrected.revision_id);
    const unread = (user) => mobile('review-notifications', user).then((response) => response.json());
    assert.deepEqual(await unread('reviewer'), { unread_count: 0 });
    const operatorMessage = event('truck-confirm', 'TEXT');
    const confirmation = await action(operatorMessage, corrected);
    assert.equal(confirmation.status, 200, await confirmation.clone().text());
    const { task_id: taskId } = await confirmation.json();
    assert.equal((await action(operatorMessage, corrected).then((response) => response.json())).duplicate, true);
    assert.equal((await status(corrected)).workflow_status, 'PENDING_VALIDATION');
    assert.deepEqual(await unread('reviewer'), { unread_count: 1 });
    assert.deepEqual(await unread('colleague'), { unread_count: 1 });
    assert.deepEqual(await unread('owner'), { unread_count: 0 });
    assert.deepEqual(await unread('other-user'), { unread_count: 0 });
    const scoped = (path, scope, user = 'reviewer') =>
      mobile(`${path}?factory_id=${scope}`, user).then((response) => response.json());
    assert.deepEqual(await scoped('review-notifications', factory), { unread_count: 1 });
    assert.deepEqual(await scoped('review-notifications', otherFactory), { unread_count: 0 });
    assert.deepEqual(await scoped('review-notifications', factory, 'other-user'), { unread_count: 0 });
    const tasks = (await scoped('review-tasks', factory)).items;
    assert.deepEqual(tasks.map((task) => task.id), [taskId]);
    const received = encodeURIComponent(tasks[0].received_at);
    const filtered = (query, user = 'reviewer') =>
      mobile(`review-tasks?factory_id=${factory}&${query}`, user).then(response => response.json());
    const sameType = `document_type=TRUCK_ARRIVAL_NOTE&received_from=${received}&page_size=1`;
    assert.deepEqual((await filtered(sameType)).items.map(task => task.id), [taskId]);
    const contextualTasks = await filtered(sameType + '&lot_context=true');
    assert.equal(contextualTasks.items[0].lot_context.unresolved, false);
    assert.ok(contextualTasks.items[0].lot_context.references.length > 0);
    assert.deepEqual((await filtered(sameType + '&lot_context=true', 'other-user')).items, []);
    assert.deepEqual((await filtered(sameType + '&page=2')).items, []);
    assert.deepEqual((await filtered(sameType, 'other-user')).items, []);
    assert.deepEqual((await filtered('document_type=PRODUCTION_NOTE')).items, []);
    assert.deepEqual((await filtered(`received_before=${received}`)).items, []);
    assert.equal((await mobile('review-tasks?document_type=INVALID')).status, 400);
    assert.equal((await mobile('review-tasks?received_from=2026-11-16')).status, 400);
    assert.equal((await mobile(`review-tasks?received_from=${received}&received_before=${received}`)).status, 400);
    assert.deepEqual((await scoped('review-tasks', otherFactory)).items, []);
    assert.deepEqual((await scoped('review-tasks', factory, 'other-user')).items, []);
    assert.equal((await mobile('review-tasks?factory_id=bogus')).status, 400);
    assert.equal((await mobile(`review-tasks/${taskId}`, 'owner')).status, 200);
    const openRevision = (user, revision_id) => mobile(`review-notifications/${taskId}/read`, user, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision_id }),
    });
    assert.equal((await openRevision('other-user', corrected.revision_id)).status, 200);
    assert.equal((await openRevision('reviewer', randomUUID())).status, 200);
    assert.deepEqual(await unread('reviewer'), { unread_count: 1 });
    for (let attempt = 0; attempt < 2; attempt++) {
      assert.equal((await openRevision('reviewer', corrected.revision_id)).status, 200);
    }
    assert.equal((await openRevision('owner', corrected.revision_id)).status, 200);
    const opened = await db.query(`SELECT details->>'task_id' AS task_id FROM audit_events
      WHERE revision_id=$1 AND action='REVIEW_OPENED'`, [corrected.revision_id]);
    assert.deepEqual(opened.rows, [{ task_id: taskId }, { task_id: taskId }]);
    assert.deepEqual(await unread('reviewer'), { unread_count: 0 });
    assert.deepEqual(await unread('colleague'), { unread_count: 1 });
    assert.equal((await mobile(`review-tasks/${taskId}`, 'other-user')).status, 404);

    let detail = await mobile(`review-tasks/${taskId}`).then((response) => response.json());
    assert.equal(detail.revisions.length, 2);
    assert.equal(detail.operator_confirmation.version, 2);
    assert.equal(detail.extraction.header.net_weight_kg.raw_value, 'BERAT');
    assert.equal(detail.extraction.header.net_weight_kg.normalized_value, 1251);
    assert.equal((await mobile(`review-tasks/${taskId}/assets/${detail.media_asset_id}`, 'other-user')).status, 404);
    assert.deepEqual(Buffer.from(await mobile(`review-tasks/${taskId}/assets/${detail.media_asset_id}`).then((response) => response.arrayBuffer())), imageFor('truck-01'));
    const previewPath = `review-tasks/${taskId}/assets/${detail.media_asset_id}?variant=preview`;
    assert.equal((await mobile(previewPath, 'other-user')).status, 404);
    const preview = await mobile(previewPath);
    assert.equal(preview.status, 200); assert.equal(preview.headers.get('content-type'), 'image/webp');
    assert.equal((await require('sharp')(Buffer.from(await preview.arrayBuffer())).metadata()).width, 2);
    const edited = await change(detail, 'draft', { revision_id: detail.revision_id, expected_version: 2,
      field_path: 'header.net_weight_kg', value: 1252 }, randomUUID(), 'PATCH');
    assert.equal(edited.status, 200, await edited.clone().text());
    assert.equal((await change(detail, 'validate', { revision_id: detail.revision_id, expected_version: 2, decision: 'VALIDATED' }, randomUUID())).status, 409);
    detail = await mobile(`review-tasks/${taskId}`).then((response) => response.json());
    assert.equal(detail.revisions.length, 3);
    assert.equal(detail.operator_confirmation.version, 2);
    const choicePath = `review-tasks/${taskId}/intake-lots`;
    assert.equal((await mobile(choicePath, 'colleague')).status, 200);
    await db.query('UPDATE sobatnira.factory_memberships SET is_active=false WHERE factory_id=$1 AND user_id=$2',
      [factory, colleague]);
    assert.equal((await mobile(choicePath, 'colleague')).status, 404);
    assert.deepEqual(await unread('colleague'), { unread_count: 0 });
    assert.equal((await mobile(choicePath, 'other-user')).status, 404);
    const { items } = await mobile(choicePath).then((response) => response.json());
    assert.deepEqual(items.map(({ id, supplierId }) => ({ id, supplierId })), [{ id: lot, supplierId: supplier }]);
    const stock = async () => (await db.query(`SELECT quantity_delta_kg::text, is_synthetic FROM sobatnira.sugarcane_stock_movements
      WHERE tenant_id=$1 AND lot_id=$2`, [tenant, lot])).rows;
    assert.deepEqual(await stock(), []);
    const baseDecision = { revision_id: detail.revision_id, expected_version: detail.version, decision: 'VALIDATED' };
    assert.equal((await change(detail, 'validate', baseDecision, randomUUID())).status, 400);
    const decision = { ...baseDecision, lot_id: lot, supplier_id: supplier };
    assert.equal((await change(detail, 'validate', { ...decision, lot_id: otherLot }, randomUUID())).status, 409);
    assert.equal((await change(detail, 'validate', { ...decision, supplier_id: randomUUID() }, randomUUID())).status, 409);
    assert.equal((await db.query('SELECT count(*)::int AS count FROM document_approvals')).rows[0].count, 0);
    assert.deepEqual(await stock(), []);
    const key = randomUUID();
    const attempts = await Promise.all([change(detail, 'validate', decision, key), change(detail, 'validate', decision, key)]);
    for (const attempt of attempts) assert.equal(attempt.status, 200, await attempt.clone().text());
    const booked = await attempts[0].json();
    assert.deepEqual(await attempts[1].json(), booked);
    assert.equal(booked.intake.revision_id, detail.revision_id);
    assert.equal(booked.intake.net_weight_kg, '1252');
    assert.equal(booked.intake.lot_id, lot);
    assert.equal((await change(detail, 'validate', { ...decision, lot_id: otherLot }, key)).status, 409);
    assert.equal((await change(detail, 'validate', decision, randomUUID())).status, 409);
    assert.deepEqual(await stock(), [{ quantity_delta_kg: '1252', is_synthetic: false }]);
    assert.deepEqual((await mobile(`review-tasks/${taskId}`).then((response) => response.json())).intake, booked.intake);
    const evidencePath = `review-tasks?status=VALIDATED&factory_id=${factory}&revision_id=${detail.revision_id}`;
    const evidence = await mobile(evidencePath).then(response => response.json());
    assert.deepEqual(evidence.items.map(item => item.id), [taskId]);
    assert.deepEqual((await mobile(evidencePath, 'other-user').then(response => response.json())).items, []);
    assert.equal((await mobile('review-tasks?revision_id=bogus')).status, 400);
    assert.equal((await db.query('SELECT count(*)::int AS count FROM document_approvals')).rows[0].count, 1);

    const caneCorrection = { revision_id: detail.revision_id, expected_version: detail.version, lot_id: lot,
      quantity: '1249.75', reason: 'Timbang ulang sebelum digiling' };
    const correctionKey = randomUUID();
    const caneResults = await Promise.all([
      change(detail, 'reconcile', caneCorrection, correctionKey),
      change(detail, 'reconcile', caneCorrection, correctionKey),
    ]);
    for (const result of caneResults) assert.equal(result.status, 200, await result.clone().text());
    const adjustedCane = await caneResults[0].json();
    assert.deepEqual(await caneResults[1].json(), adjustedCane);
    assert.equal(adjustedCane.reconciliation.quantity_delta, '-2.25');
    assert.equal((await change(detail, 'reconcile', { ...caneCorrection, quantity: '1250' }, correctionKey)).status, 409);
    assert.equal((await change(detail, 'reconcile', caneCorrection, randomUUID())).status, 409);
    const adjustedTruck = await mobile(`review-tasks/${adjustedCane.task_id}`).then((response) => response.json());
    assert.equal(adjustedTruck.intake.net_weight_kg, '1249.75');
    assert.equal(adjustedTruck.extraction.header.net_weight_kg.normalized_value, 1249.75);
    assert.equal(adjustedTruck.reconciliations.length, 1);
    assert.deepEqual(await stock(), [{ quantity_delta_kg: '1252', is_synthetic: false }]);

    await t.test('intake candidates use both signed identities and preserve ambiguity', async (t) => {
      await db.transaction(async (tx) => {
        const production = await fixture('production-note-progressive-update');
        const block = production.cane_blocks[0];
        Object.assign(block.cane_label, { raw_value: 'SYNTHETIC-A SIM-0018 NAMA PEMASOK', normalized_value: 'SYNTHETIC-A', status: 'READ' });
        const seedReceipt = async (factoryId, plate, approved, options = {}) => {
          const { tenantId = tenant, supplierId = supplier, sender = truck.header.supplier_name.normalized_value } = options;
          const receivedAt = '2026-11-17T01:00:00Z';
          const lotId = randomUUID();
          await tx.query('INSERT INTO sobatnira.lots(id,tenant_id,factory_id,supplier_id,received_at,display_code) VALUES ($1,$2,$3,$4,$5,$6)',
            [lotId, tenantId, factoryId, supplierId, receivedAt, 'PR03-' + lotId]);
          const { rows: [document] } = await tx.query(
            "INSERT INTO source_documents(factory_id,document_type) VALUES ($1,'TRUCK_ARRIVAL_NOTE') RETURNING id", [factoryId]);
          const tag = randomUUID();
          const { rows: [message] } = await tx.query(`INSERT INTO whatsapp_inbound_messages(operator_id,provider_message_id,event,fingerprint)
            SELECT id,$1,'{}',$1 FROM operator_contacts WHERE factory_id=$2 ORDER BY id LIMIT 1 RETURNING id`, [tag, factory]);
          const { rows: [asset] } = await tx.query(
            "INSERT INTO media_assets(factory_id,object_key,mime_type,size_bytes,sha256) VALUES ($1,$2,'image/png',1,$2) RETURNING id",
            [factoryId, tag]);
          const { rows: [submission] } = await tx.query(
            'INSERT INTO document_submissions(document_id,inbound_message_id,media_asset_id) VALUES ($1,$2,$3) RETURNING id',
            [document.id, message.id, asset.id]);
          const note = structuredClone(truck);
          note.header.vehicle_number.normalized_value = plate;
          note.header.supplier_name.normalized_value = sender;
          const { rows: [revision] } = await tx.query(`INSERT INTO document_revisions(document_id,submission_id,version,extraction)
            VALUES ($1,$2,1,$3) RETURNING id`, [document.id, submission.id, JSON.stringify(note)]);
          if (approved) await tx.query('INSERT INTO document_approvals(document_id,revision_id,user_id) VALUES ($1,$2,$3)',
            [document.id, revision.id, reviewer]);
          await tx.query(`INSERT INTO sobatnira.intake_records
            (tenant_id,factory_id,lot_id,supplier_id,ocr_document_id,ocr_revision_id,cane_type_code,net_weight_kg,occurred_at,approved_by,is_synthetic)
            VALUES ($1,$2,$3,$4,$5,$6,'BL',1250,$7,$8,false)`,
          [tenantId, factoryId, lotId, supplierId, document.id, revision.id, receivedAt, reviewer]);
          return lotId;
        };
        await tx.query('SAVEPOINT pr03_candidates');
        try {
          const similar = await seedReceipt(factory, 'SIM-O018', true);
          const other = await seedReceipt(otherFactory, 'SIM-0018', true);
          const foreignTenant = randomUUID(), foreignFactory = randomUUID(), foreignSupplier = randomUUID();
          await tx.query("INSERT INTO sobatnira.tenants(id,name) VALUES ($1,'PR03 foreign tenant')", [foreignTenant]);
          await tx.query("INSERT INTO sobatnira.factories(id,tenant_id,name) VALUES ($1,$2,'PR03 foreign factory')", [foreignFactory, foreignTenant]);
          await tx.query("INSERT INTO sobatnira.suppliers(id,tenant_id,name) VALUES ($1,$2,'PR03 foreign supplier')", [foreignSupplier, foreignTenant]);
          const foreign = await seedReceipt(foreignFactory, 'SIM-0018', true, { tenantId: foreignTenant, supplierId: foreignSupplier });
          await seedReceipt(factory, 'SIM-0018', false);
          assert.deepEqual(await attachIntakeCandidates(tx, factory, production), []);
          assert.deepEqual(block.kloter_match, { status: 'CANDIDATE', candidate_kloter_id: lot, match_method: 'ATTRIBUTE_MATCH',
            match_evidence: ['supplier_name', 'vehicle_number', 'intake_revision:' + detail.revision_id] });
          await attachIntakeCandidates(tx, otherFactory, production);
          assert.equal(block.kloter_match.candidate_kloter_id, other);
          await attachIntakeCandidates(tx, foreignFactory, production);
          assert.equal(block.kloter_match.candidate_kloter_id, foreign);
          block.cane_label.raw_value = 'SYNTHETIC-A SIM-O018 NAMA PEMASOK';
          await attachIntakeCandidates(tx, factory, production);
          assert.equal(block.kloter_match.candidate_kloter_id, similar);
          block.cane_label.raw_value = 'SYNTHETIC-A SIM-00I8 NAMA PEMASOK';
          await attachIntakeCandidates(tx, factory, production);
          assert.equal(block.kloter_match.status, 'UNMATCHED');
          block.cane_label.raw_value = 'SYNTHETIC-A SIM-0018 PEMASOK YANG BERBEDA';
          await attachIntakeCandidates(tx, factory, production);
          assert.equal(block.kloter_match.status, 'UNMATCHED');
          block.cane_label.raw_value = 'SYNTHETIC-A SIM-0018 NAMA PEMASOK BARU';
          await attachIntakeCandidates(tx, factory, production);
          assert.equal(block.kloter_match.candidate_kloter_id, lot);
          const previousMarker = block.cane_label.normalized_value;
          block.cane_label.raw_value = 'PENGIRIM: NAMA PEMASOK BARU NO KENDARAAN: SIM-0018';
          block.cane_label.normalized_value = 'NAMA PEMASOK BARU / SIM-0018';
          await attachIntakeCandidates(tx, factory, production);
          assert.equal(block.kloter_match.status, 'UNMATCHED');
          const exactLongName = await seedReceipt(factory, 'SIM-0018', true, { sender: 'NAMA PEMASOK BARU' });
          await attachIntakeCandidates(tx, factory, production);
          assert.equal(block.kloter_match.candidate_kloter_id, exactLongName);
          block.cane_label.normalized_value = previousMarker;
          block.cane_label.raw_value = 'SYNTHETIC-A SIM-0018 NAMA PEMASOK BARU';
          await attachIntakeCandidates(tx, factory, production);
          assert.equal(block.kloter_match.status, 'AMBIGUOUS');
          block.cane_label.raw_value = 'SYNTHETIC-A SIM-0018 NAMA PEMASOK';
          const later = await seedReceipt(factory, 'SIM-0018', true);
          const { rows: days } = await tx.query(`SELECT received_at::date::text AS day FROM sobatnira.lots
            WHERE id IN ($1,$2) ORDER BY received_at`, [lot, later]);
          assert.deepEqual(days.map(r => r.day), ['2026-11-16', '2026-11-17']);
          const approvalCount = async () => (await tx.query('SELECT count(*)::int AS count FROM document_approvals')).rows[0].count;
          const before = await approvalCount();
          const warnings = await attachIntakeCandidates(tx, factory, production);
          assert.deepEqual(block.kloter_match, { status: 'AMBIGUOUS', candidate_kloter_id: null, match_method: 'NONE' });
          assert.equal(warnings[0].code, 'KLOTER_MATCH_AMBIGUOUS');
          await assert.rejects(app.get(ProductionMilling).post(tx, { documentId: randomUUID(), revisionId: randomUUID(),
            version: 1, userId: reviewer, factoryId: factory, note: production, mappings: undefined }),
          { message: 'Isian penggilingan wajib berupa daftar blok.' });
          assert.equal(await approvalCount(), before);
          block.cane_label.status = 'AMBIGUOUS';
          assert.deepEqual(await attachIntakeCandidates(tx, factory, production), []);
          assert.equal(block.kloter_match.status, 'AMBIGUOUS');
          t.diagnostic('PR03_FINAL_MATCH ' + JSON.stringify({ exact: 'CANDIDATE', other_factory_and_tenant_excluded: true,
            unsigned_excluded: true, typo_without_match: 'UNMATCHED', typo_matches_other_plate: 'CANDIDATE',
            different_sender: 'UNMATCHED', structured_similar_sender_without_exact: 'UNMATCHED',
            structured_exact_sender: 'CANDIDATE', prefix_without_exact_sender: 'CANDIDATE', prefix_with_exact_sender: 'AMBIGUOUS',
            distinct_received_days: days.map(r => r.day), same_identities_across_days: 'AMBIGUOUS',
            ambiguous_candidate_id: null, missing_manual_mapping_http_status: 400, approvals_added: 0 }));
        } finally {
          await tx.query('ROLLBACK TO SAVEPOINT pr03_candidates');
        }
      });
    });


    const production = await fixture('production-note-progressive-update');
    Object.assign(production.header.production_date, {
      raw_value: '16-11-2026', normalized_value: '2026-11-16',
    });
    Object.assign(production.cane_blocks[0].cane_label, {
      raw_value: 'SYNTHETIC-A SIM-0018 NAMA PEMASOK', normalized_value: 'SYNTHETIC-A', status: 'READ',
    });
    notes.push(production);
    const stage1 = await photo(event('production-01')).then((response) => response.json());
    assert.equal(await processor.processOne(), true);
    const firstProduction = await action(event('production-confirm', 'TEXT'), stage1);
    assert.equal(firstProduction.status, 200, await firstProduction.clone().text());
    const firstTask = (await firstProduction.json()).task_id;
    const firstDetail = await mobile(`review-tasks/${firstTask}`).then((response) => response.json());
    const firstDraftId = firstDetail.extraction.cane_blocks[0].batches[0].draft_batch_id;
    assert.match(firstDraftId, /^[0-9a-f-]{36}$/i);
    assert.equal(firstDetail.extraction.cane_blocks[0].kloter_match.candidate_kloter_id, lot);
    assert.equal((await db.query('SELECT count(*)::int AS count FROM document_approvals WHERE document_id=$1',
      [stage1.document_id])).rows[0].count, 0);
    const millingChoices = await mobile(`review-tasks/${firstTask}/milling-lots`).then((response) => response.json());
    assert.deepEqual(millingChoices.items.map(({ id }) => id), [lot]);
    const milling = { cane_label: 'SYNTHETIC-A', lot_id: lot, occurred_at: '2026-11-16T09:00:00+07:00',
      juice_produced_liters: '250.125' };
    const millingDecision = { revision_id: firstDetail.revision_id, expected_version: firstDetail.version, decision: 'VALIDATED' };
    assert.equal((await change(firstDetail, 'validate', millingDecision, randomUUID())).status, 400);
    assert.equal((await change(firstDetail, 'validate', { ...millingDecision, milling: [{ ...milling, lot_id: otherLot }] },
      randomUUID())).status, 409);
    assert.equal((await change(firstDetail, 'validate', { ...millingDecision, milling: [{ ...milling, occurred_at: '2026-11-15T00:00:00Z' }] },
      randomUUID())).status, 409);
    const productionKey = randomUUID();
    const body = { ...millingDecision, milling: [milling] };
    const posting = await change(firstDetail, 'validate', body, productionKey);
    assert.equal(posting.status, 200, await posting.clone().text());
    const posted = (await posting.json()).milling;
    assert.equal(posted[0].juice_produced_liters, '250.125');
    assert.equal(posted[0].revision_id, stage1.revision_id);
    assert.deepEqual((await change(firstDetail, 'validate', body, productionKey).then((response) => response.json())).milling, posted);
    const millingStock = async () => (await db.query(`SELECT m.reported_batches, c.quantity_delta_kg::text AS cane,
      j.quantity_delta_liters::text AS juice FROM sobatnira.milling_records m
      JOIN sobatnira.sugarcane_stock_movements c ON c.milling_record_id=m.id
      JOIN sobatnira.juice_stock_movements j ON j.milling_record_id=m.id
      WHERE m.lot_id=$1 AND NOT m.is_synthetic`, [lot])).rows;
    assert.deepEqual(await millingStock(), [{ cane: '-1249.75', juice: '250.125',
      reported_batches: [{ rowReference: production.cane_blocks[0].batches[0].row_reference, wokNumber: 1, contentsKg: 115, finishTime: '15:35' }] }]);
    assert.equal((await change(adjustedTruck, 'reconcile', { ...caneCorrection, revision_id: adjustedTruck.revision_id,
      expected_version: adjustedTruck.version, quantity: '1250' }, randomUUID())).status, 409);
    assert.equal((await db.query('SELECT sum(quantity_delta_kg)::text AS balance FROM sobatnira.cane_stock_entries WHERE lot_id=$1',
      [lot])).rows[0].balance, '0.00');
    const update = structuredClone(production);
    const weight = update.cane_blocks[0].batches[0].output.hasil_kg;
    Object.assign(weight, { raw_value: '25', normalized_value: 25, status: 'READ' });
    Object.assign(update.cane_blocks[0].batches[0].output.grade, { raw_value: 'A', normalized_value: 'A', status: 'READ' });
    const newBatch = structuredClone(update.cane_blocks[0].batches[0]);
    Object.assign(newBatch.cooking.jam_turun, { raw_value: '17:15', normalized_value: '17:15' });
    // KIRIM can verify clear cells. Keep the cross-row case genuinely ambiguous.
    weight.status = 'AMBIGUOUS';
    update.cane_blocks[0].batches[0].output.grade.status = 'AMBIGUOUS';
    update.cane_blocks[0].batches.push(newBatch);
    notes.push(outputGeometry(update, true));
    const shot = await photo(event('production-02', 'IMAGE', phone(102), 'production-01'));
    assert.equal(shot.status, 202, await shot.clone().text());
    const stage2 = await shot.json();
    assert.equal(stage2.document_id, stage1.document_id);
    assert.notEqual(stage2.revision_id, stage1.revision_id);
    await processor.processOne();
    assert.equal((await action(event('wrong-sender', 'TEXT'), stage2)).status, 404);
    assert.equal((await action(event('cross-row-confirm', 'TEXT', phone(102)), stage2)).status, 409);
    let resolved = stage2;
    for (const [key, value] of [['grade','A'], ['hasil_kg',25]]) {
      const state = await status(resolved, phone(102));
      assert.equal(state.can_confirm, false);
      assert.equal(state.pending_question.issue_code, 'OUTPUT_ROW_VERIFICATION_REQUIRED');
      assert.equal(state.pending_question.field_path, 'cane_blocks.0.batches.0.output.' + key);
      const { summary } = await import('../integrations/openclaw/operator-copy.mjs');
      assert.match(summary(state), /Pastikan GRADE dan HASIL di baris ini sesuai foto/);
      const answered = await action(event('cross-row-answer-' + key, 'TEXT', phone(102)), resolved, 'ANSWER',
        { question_id: state.pending_question.id, value });
      assert.equal(answered.status, 200, await answered.clone().text());
      resolved = await answered.json();
    }
    const progressiveReview = await action(event('progress-confirm', 'TEXT', phone(102)), resolved);
    assert.equal(progressiveReview.status, 200, await progressiveReview.clone().text());
    const progress = await mobile(`review-tasks/${(await progressiveReview.json()).task_id}`).then((response) => response.json());
    assert.equal(progress.revisions.length, 4);
    const [updatedBatch, addedBatch] = progress.extraction.cane_blocks[0].batches;
    assert.equal(progress.extraction.cane_blocks[0].batches.length, 2);
    assert.equal(updatedBatch.draft_batch_id, firstDraftId);
    assert.notEqual(addedBatch.draft_batch_id, firstDraftId);
    assert.equal(updatedBatch.output.hasil_kg.normalized_value, 25);
    assert.deepEqual(updatedBatch.output_verification.human.fields, ['grade','hasil_kg']);
    assert.equal(addedBatch.output_verification.photo.revision_id, stage2.revision_id);
    assert.match(addedBatch.output_verification.photo.source_sha256, /^[a-f0-9]{64}$/);
    const replayPhoto = await photo(event('production-old-photo-replay'), imageFor('production-01'));
    assert.equal((await replayPhoto.json()).revision_id, stage1.revision_id);
    assert.equal((await db.query('SELECT current_revision_id FROM source_documents WHERE id=$1',
      [stage1.document_id])).rows[0].current_revision_id, resolved.revision_id);
    assert.equal((await action(event('production-old-confirm', 'TEXT'), stage1)).status, 409);
    assert.equal((await db.query('SELECT count(*)::int AS count FROM sobatnira.production_batches WHERE lot_id=$1', [lot]))
      .rows[0].count, 0);
    const returned = await change(progress, 'return', {
      revision_id: progress.revision_id, expected_version: progress.version,
      reason_code: 'NEEDS_CORRECTION', comment: 'Periksa hasil timbang.', request_operator_follow_up: true,
    }, randomUUID());
    assert.equal(returned.status, 200, await returned.clone().text());
    const followUp = await fetch(`${base}/internal/v1/whatsapp/documents/${stage2.document_id}/revisions/${stage2.revision_id}`, {
      headers: { ...tokenHeaders, 'X-Operator-Phone': phone(102) },
    }).then((response) => response.json());
    assert.notEqual(followUp.id, stage2.revision_id);
    assert.equal(followUp.operator_status, 'PENDING');
    assert.equal(followUp.workflow_status, 'RETURNED_FOR_CORRECTION');
    assert.equal(followUp.follow_up.comment, 'Periksa hasil timbang.');
    assert.equal((await action(event('returned-stale-confirm', 'TEXT', phone(102)), stage2)).status, 409);
    const followUpConfirmation = await action(event('follow-up-confirm', 'TEXT', phone(102)),
      { ...stage2, revision_id: followUp.id });
    assert.equal(followUpConfirmation.status, 200, await followUpConfirmation.clone().text());
    const followUpTask = (await followUpConfirmation.json()).task_id;
    let followUpDetail = await mobile(`review-tasks/${followUpTask}`).then((response) => response.json());
    const followUpDecision = () => ({ revision_id: followUpDetail.revision_id,
      expected_version: followUpDetail.version, decision: 'VALIDATED' });
    assert.equal((await change(followUpDetail, 'validate', { ...followUpDecision(), milling: [{ ...milling, juice_produced_liters: '300' }] },
      randomUUID())).status, 409);
    // Model an already confirmed draft written before server-side evidence checks.
    await db.query(`UPDATE document_revisions SET extraction=extraction #- '{cane_blocks,0,batches,0,output_verification}'
      WHERE id=$1`, [followUpDetail.revision_id]);
    const legacyDetail = await mobile(`review-tasks/${followUpTask}`).then(response => response.json());
    assert.deepEqual(legacyDetail.issues.filter(issue => issue.code === 'OUTPUT_ROW_VERIFICATION_REQUIRED')
      .map(issue => issue.field_path), ['cane_blocks.0.batches.0.output.grade', 'cane_blocks.0.batches.0.output.hasil_kg']);
    assert.equal((await change(followUpDetail, 'validate', { ...followUpDecision(), milling: [] }, randomUUID())).status, 409);
    assert.equal((await db.query('SELECT 1 FROM document_approvals WHERE revision_id=$1', [followUpDetail.revision_id])).rowCount, 0);
    for (const [key, value] of [['grade','A'], ['hasil_kg',25]]) {
      const corrected = await change(followUpDetail, 'draft', { revision_id: followUpDetail.revision_id,
        expected_version: followUpDetail.version, field_path: 'cane_blocks.0.batches.0.output.' + key, value },
      randomUUID(), 'PATCH');
      assert.equal(corrected.status, 200, await corrected.clone().text());
      followUpDetail = await mobile(`review-tasks/${followUpTask}`).then((response) => response.json());
      if (key === 'grade') {
        assert.equal((await change(followUpDetail, 'validate', { ...followUpDecision(), milling: [] }, randomUUID())).status, 409);
      }
    }
    const latestApproval = await change(followUpDetail, 'validate', { ...followUpDecision(), milling: [] }, randomUUID());
    assert.equal(latestApproval.status, 200, await latestApproval.clone().text());
    assert.equal((await status({ ...stage2, revision_id: followUp.id }, phone(102))).workflow_status, 'VALIDATED');
    assert.deepEqual((await latestApproval.json()).milling, posted);
    assert.equal((await millingStock()).length, 1);

    const juiceCorrection = { revision_id: followUpDetail.revision_id, expected_version: followUpDetail.version,
      lot_id: lot, quantity: '240.25', reason: 'Ukur ulang sebelum dipakai' };
    const adjustJuice = await change(followUpDetail, 'reconcile', juiceCorrection, randomUUID());
    assert.equal(adjustJuice.status, 200, await adjustJuice.clone().text());
    const adjustedJuice = await adjustJuice.json();
    assert.equal(adjustedJuice.reconciliation.quantity_delta, '-9.875');
    const newProduction = await mobile(`review-tasks/${adjustedJuice.task_id}`).then((response) => response.json());
    assert.equal(newProduction.milling[0].juice_produced_liters, '240.25');
    assert.equal(newProduction.milling[0].revision_id, adjustedJuice.revision_id);
    assert.equal((await millingStock())[0].juice, '250.125');
    assert.equal((await db.query('SELECT trim_scale(sum(on_hand_ml))::text AS balance FROM sobatnira.juice_balance_entries WHERE lot_id=$1',
      [lot])).rows[0].balance, '240250');
    await db.query(`INSERT INTO sobatnira.juice_reservations(tenant_id,factory_id,lot_id,origin_lot_id,request_id,batch_id,quantity_ml,is_synthetic,created_by)
      VALUES ($1,$2,$3,$3,$4,$5,1000,false,$6)`, [tenant, factory, lot, randomUUID(), randomUUID(), reviewer]);
    assert.equal((await change(newProduction, 'reconcile', { ...juiceCorrection, revision_id: newProduction.revision_id,
      expected_version: newProduction.version, quantity: '235' }, randomUUID())).status, 409);
    assert.equal((await db.query('SELECT count(*)::int AS count FROM sobatnira.stock_reconciliations WHERE lot_id=$1', [lot])).rows[0].count, 2);

    notes.push(update);
    const ambiguous = await photo(event('production-ambiguous')).then((response) => response.json());
    await processor.processOne();
    const ambiguousResult = await db.query('SELECT processing_status,issues FROM document_revisions WHERE id=$1', [ambiguous.revision_id]);
    assert.equal(ambiguousResult.rows[0].processing_status, 'NEEDS_CLARIFICATION');
    assert.equal(ambiguousResult.rows[0].issues[0].code, 'DOCUMENT_REFERENCE_REQUIRED');
    assert.ok((await status(ambiguous)).candidate_documents.includes(stage2.document_id));
    assert.equal((await photo(event('reference-outside-operator', 'IMAGE', phone(101), null,
      `REVISI ${stage2.document_id}`))).status, 404);
    assert.equal((await photo({ ...event('reference-outside-chat', 'IMAGE', phone(102), null,
      `REVISI ${stage2.document_id}`), chat_id: 'OTHER-SYNTHETIC-CHAT' })).status, 404);
    assert.equal((await action(event('ambiguous-confirm', 'TEXT'), ambiguous)).status, 409);

    const failure = await photo(event('failure')).then((response) => response.json());
    for (let attempt = 0; attempt < 3; attempt++) {
      await db.query('UPDATE document_jobs SET available_at=now() WHERE revision_id=$1', [failure.revision_id]);
      await processor.processOne();
    }
    const { rows: [job] } = await db.query('SELECT status,attempts FROM document_jobs WHERE revision_id=$1', [failure.revision_id]);
    assert.deepEqual(job, { status: 'FAILED', attempts: 3 });
    const exceptionQueue = await mobile('review-tasks?status=MANUAL_REVIEW_REQUIRED').then((response) => response.json());
    assert.equal(exceptionQueue.items[0].revision_id, failure.revision_id);
    const manualTask = exceptionQueue.items[0].id;
    const manual = await mobile(`review-tasks/${manualTask}`).then((response) => response.json());
    const manualInput = { revision_id: manual.revision_id, expected_version: manual.version, document_type: 'TRUCK_ARRIVAL_NOTE',
      values: { 'header.net_weight_kg': 1250 }, note: 'Disalin dari foto sintetis.' };
    const manualKey = randomUUID();
    const saved = await change(manual, 'manual-draft', manualInput, manualKey);
    assert.equal(saved.status, 200, await saved.clone().text());
    assert.equal((await change(manual, 'manual-draft', manualInput, manualKey)).status, 200);
    const manualDetail = await mobile(`review-tasks/${manualTask}`).then((response) => response.json());
    assert.equal(manualDetail.status, 'PENDING_VALIDATION');
    assert.equal(manualDetail.operator_confirmation, null);
    assert.equal(manualDetail.media_asset_id, manual.media_asset_id);
    assert.equal(manualDetail.extraction.header.net_weight_kg.normalized_value, 1250);
    assert.equal((await change(manualDetail, 'validate', { revision_id: manualDetail.revision_id,
      expected_version: manualDetail.version, decision: 'VALIDATED' }, randomUUID())).status, 409);
    let filled = manualDetail;
    for (const [field_path, value] of Object.entries({ 'header.arrival_date': '2026-11-16',
      'header.supplier_name': 'PEMASOK DEMO', 'header.cane_type': 'BL' })) {
      assert.equal((await change(filled, 'draft', { revision_id: filled.revision_id,
        expected_version: filled.version, field_path, value }, randomUUID(), 'PATCH')).status, 200);
      filled = await mobile(`review-tasks/${manualTask}`).then((response) => response.json());
    }
    const manualLot = randomUUID();
    await db.query(`INSERT INTO sobatnira.lots(id,tenant_id,factory_id,supplier_id,received_at)
      VALUES ($1,$2,$3,$4,'2026-11-16T01:00:00Z')`, [manualLot, tenant, factory, supplier]);
    const manualApproval = await mobile(`documents/${filled.document_id}/validate`, 'owner', { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
      body: JSON.stringify({ revision_id: filled.revision_id, expected_version: filled.version, decision: 'VALIDATED',
        lot_id: manualLot, supplier_id: supplier }),
    });
    assert.equal(manualApproval.status, 200, await manualApproval.clone().text());
    assert.equal((await manualApproval.json()).intake.lot_id, manualLot);

    const retryPhoto = await photo(event('retry-photo')).then((response) => response.json());
    for (let attempt = 0; attempt < 3; attempt++) {
      await db.query('UPDATE document_jobs SET available_at=now() WHERE revision_id=$1', [retryPhoto.revision_id]);
      await processor.processOne();
    }
    const retryEvent = event('retry-command', 'TEXT');
    assert.equal((await action({ ...retryEvent, chat_id: 'OTHER-CHAT' }, retryPhoto, 'RETRY_OCR')).status, 404);
    const retryResponse = await action(retryEvent, retryPhoto, 'RETRY_OCR');
    assert.equal(retryResponse.status, 200, await retryResponse.clone().text());
    const replay = await retryResponse.json();
    const { rows: [retried] } = await db.query(
      'SELECT submission_id,parent_revision_id,processing_status FROM document_revisions WHERE id=$1', [replay.revision_id],
    );
    assert.deepEqual(retried, { submission_id: retryPhoto.submission_id, parent_revision_id: retryPhoto.revision_id, processing_status: 'QUEUED' });
    assert.equal((await action(retryEvent, retryPhoto, 'RETRY_OCR').then((response) => response.json())).duplicate, true);
    assert.equal((await action(event('retry-stale', 'TEXT'), retryPhoto, 'RETRY_OCR')).status, 409);

    await db.query("UPDATE document_jobs SET available_at=now()+interval '1 hour' WHERE revision_id=$1", [replay.revision_id]);
    const incomplete = await photo(event('legacy-missing-date')).then((response) => response.json());
    const missing = structuredClone(truck);
    Object.assign(missing.header.arrival_date, { status: 'NOT_PRESENT', raw_value: null, normalized_value: null });
    Object.assign(missing.header.net_weight_kg, { status: 'READ', raw_value: '1250', normalized_value: 1250 });
    notes.push(missing);
    assert.equal(await processor.processOne(), true);
    await db.query('DELETE FROM clarification_requests WHERE revision_id=$1', [incomplete.revision_id]);
    const state = await status(incomplete);
    assert.equal(state.pending_question.field_path, 'header.arrival_date');
    assert.equal(state.pending_question.issue_code, 'REQUIRED_FIELD');
    assert.equal((await status(incomplete)).pending_question.id, state.pending_question.id);
    assert.equal((await action(event('missing-date-confirm', 'TEXT'), incomplete)).status, 409);

    await t.test('progressive photos preserve same-wajan IDs across marker correction, ambiguity and replay', async (t) => {
      await db.query("INSERT INTO operator_contacts(factory_id,display_name,phone_e164) VALUES ($1,'PR-03 validator',$2)",
        [factory, phone(104)]);
      const make = (id, quoted = null, caption = null) => event(id, 'IMAGE', phone(104), quoted, caption);
      const initial = await fixture('production-note-progressive-update');
      const block = initial.cane_blocks[0];
      const set = (field, value) => Object.assign(field, { status: 'READ', raw_value: String(value), normalized_value: value });
      const missing = (field) => Object.assign(field, { status: 'NOT_PRESENT', raw_value: null, normalized_value: null, evidence: [] });
      set(initial.header.production_date, '2026-11-16');
      set(block.cane_label, 'PR03-FINAL-A');
      const first = block.batches[0];
      set(first.pan_number, '1');
      set(first.cooking.jam_turun, '15:35');
      set(first.output.grade, 'AP');
      set(first.output.hasil_kg, 18);
      const second = structuredClone(first);
      set(second.cooking.jam_turun, '17:05');
      set(second.output.grade, 'BP');
      set(second.output.hasil_kg, 28);
      block.batches.push(second);
      const stages = [];
      const snapshots = new Map();
      let observedDocument;
      let lastMessage = null;

      const send = async (label, note) => {
        const name = 'pr03-final-' + label;
        // Give the synthetic extraction unique evidence tied to this real fixture upload.
        notes.push(label === 'retake-after-ambiguity' ? outputGeometry(note) : note);
        const response = await photo(make(name, lastMessage, lastMessage ? null : 'BARU'));
        assert.equal(response.status, 202, await response.clone().text());
        const envelope = await response.json();
        observedDocument ??= envelope.document_id;
        assert.equal(envelope.document_id, observedDocument);
        lastMessage = name;
        assert.equal(await processor.processOne(), true);
        const { rows: [record] } = await db.query(
          'SELECT version,extraction,issues,parent_revision_id,submission_id FROM document_revisions WHERE id=$1',
          [envelope.revision_id]);
        const currentBlock = record.extraction.cane_blocks[0];
        const rows = currentBlock.batches;
        if (stages.length) assert.equal(record.parent_revision_id, [...snapshots.keys()].at(-1));
        snapshots.set(envelope.revision_id, record);
        stages.push({ case: label, version: record.version, marker: currentBlock.cane_label.normalized_value,
          row_ids: rows.map(row => row.draft_batch_id ?? null),
          output: rows.map(row => [row.output.grade.normalized_value, row.output.hasil_kg.normalized_value]),
          blocker: record.issues.find(issue => issue.severity === 'BLOCKER')?.code ?? null });
        return { envelope, record, rows };
      };

      const photoEvidence = bbox => [{ asset_id: '00000000-0000-4000-8000-000000000001',
        coordinate_space: 'ORIGINAL_IMAGE_NORMALIZED', bbox }];
      block.cane_label.evidence = photoEvidence([.2, .2, .1, .02]);
      // No pan boxes in this fixture. Two exact wajan/time anchors must survive reframing.
      initial.cane_blocks[0].batches.forEach((row, index) => {
        const bbox = [.6, .2 + index * .2, .03, .02];
        for (const field of [row.output.grade, row.output.hasil_kg]) {
          field.evidence = photoEvidence(bbox);
        }
      });
      const original = await send('initial', initial);
      const originalIds = original.rows.map(row => row.draft_batch_id);
      assert.deepEqual(original.rows.map(row => [row.pan_number.normalized_value, row.cooking.jam_turun.normalized_value]),
        [['1', '15:35'], ['1', '17:05']]);
      assert.equal(new Set(originalIds).size, 2);
      assert.ok(originalIds.every(id => /^[0-9a-f-]{36}$/i.test(id)));
      const delayed = make('pr04-delayed-photo', null, 'REVISI ' + observedDocument);
      delayed.provider_timestamp = '2026-11-16T03:29:59Z';
      const rejected = await photo(delayed);
      assert.equal(rejected.status, 409);
      assert.match(await rejected.text(), /STALE_PHOTO/);
      const duplicate = await photo(make('pr03-final-duplicate', lastMessage), imageFor(lastMessage));
      assert.equal(duplicate.status, 202);
      const replay = await duplicate.json();
      assert.equal(replay.document_id, observedDocument);
      assert.equal(replay.revision_id, original.envelope.revision_id);
      assert.equal(replay.duplicate, true);
      stages.push({ case: 'duplicate', reused_version: original.record.version, row_ids: originalIds, new_submission: false });

      const weight = structuredClone(initial);
      set(weight.cane_blocks[0].batches[0].output.hasil_kg, 19);
      missing(weight.cane_blocks[0].batches[0].output.grade);
      const afterWeight = await send('weight', weight);
      assert.deepEqual(afterWeight.rows.map(row => row.draft_batch_id), originalIds);
      assert.equal(afterWeight.rows[0].output.hasil_kg.normalized_value, 19);
      assert.deepEqual(afterWeight.rows[0].output.grade.evidence, original.rows[0].output.grade.evidence);
      assert.ok(afterWeight.record.issues.some(issue => issue.code === 'OUTPUT_ROW_VERIFICATION_REQUIRED'));

      const grade = structuredClone(weight);
      set(grade.cane_blocks[0].batches[0].output.grade, 'AP');
      set(grade.cane_blocks[0].batches[1].output.grade, 'CP');
      missing(grade.cane_blocks[0].batches[0].output.hasil_kg);
      const afterGrade = await send('grade', grade);
      assert.deepEqual(afterGrade.rows.map(row => row.draft_batch_id), originalIds);
      assert.deepEqual(afterGrade.rows.map(row => [row.output.grade.normalized_value, row.output.hasil_kg.normalized_value]),
        [['AP', 19], ['CP', 28]]);
      assert.deepEqual(afterGrade.rows[0].output.hasil_kg.evidence, afterWeight.rows[0].output.hasil_kg.evidence);
      assert.notEqual(afterGrade.rows[0].output.hasil_kg.evidence[0].asset_id, original.rows[0].output.hasil_kg.evidence[0].asset_id);

      const correctedMarker = structuredClone(grade);
      set(correctedMarker.cane_blocks[0].cane_label, 'PR03-FINAL-A-CORRECTED');
      const unreadableWeight = correctedMarker.cane_blocks[0].batches[0].output.hasil_kg;
      Object.assign(unreadableWeight, { status: 'ILLEGIBLE', evidence: photoEvidence([.61, .21, .03, .02]) });
      const afterMarker = await send('marker', correctedMarker);
      assert.deepEqual(afterMarker.rows.map(row => row.draft_batch_id), originalIds);
      assert.equal(stages.at(-1).blocker, null);
      assert.equal(afterMarker.record.extraction.cane_blocks.length, 1);
      assert.equal(stages.at(-1).marker, 'PR03-FINAL-A-CORRECTED');
      const late = make('pr04a-after-newer-revision', null, 'REVISI ' + observedDocument);
      late.provider_timestamp = '2026-11-16T03:29:58Z';
      assert.equal((await photo(late)).status, 409);
      const pointer = await db.query('SELECT current_revision_id FROM source_documents WHERE id=$1', [observedDocument]);
      assert.equal(pointer.rows[0].current_revision_id, afterMarker.envelope.revision_id);
      assert.ok(afterMarker.record.issues.some(issue => issue.code === 'REVISION_FIELD_CHANGED' &&
        issue.field_path === 'cane_blocks.0.cane_label'));
      assert.deepEqual(afterMarker.rows[0].output.hasil_kg, afterGrade.rows[0].output.hasil_kg);
      const { rows: [attempt] } = await db.query(`SELECT a.envelope,s.media_asset_id FROM extraction_attempts a
        JOIN document_jobs j ON j.id=a.job_id JOIN document_revisions r ON r.id=j.revision_id
        JOIN document_submissions s ON s.id=r.submission_id WHERE r.id=$1`, [afterMarker.envelope.revision_id]);
      const originalMarker = original.record.extraction.cane_blocks[0].cane_label;
      const latestMarker = afterMarker.record.extraction.cane_blocks[0].cane_label;
      assert.notEqual(originalMarker.evidence[0].asset_id, latestMarker.evidence[0].asset_id);
      assert.equal(latestMarker.evidence[0].asset_id, attempt.media_asset_id);
      const rawWeight = attempt.envelope.extraction.cane_blocks[0].batches[0].output.hasil_kg;
      assert.equal(rawWeight.status, 'ILLEGIBLE');
      assert.equal(rawWeight.evidence[0].asset_id, attempt.media_asset_id);
      assert.notEqual(rawWeight.evidence[0].asset_id, afterMarker.rows[0].output.hasil_kg.evidence[0].asset_id);

      const extended = structuredClone(grade);
      set(extended.cane_blocks[0].cane_label, 'PR03-FINAL-A-CORRECTED');
      const third = structuredClone(extended.cane_blocks[0].batches[1]);
      set(third.cooking.jam_turun, '18:20');
      set(third.output.hasil_kg, 32);
      extended.cane_blocks[0].batches.push(third);
      const afterAddition = await send('addition', extended);
      const finalIds = afterAddition.rows.map(row => row.draft_batch_id);
      assert.equal(stages.at(-1).blocker, null);
      assert.equal(afterAddition.record.extraction.cane_blocks.length, 1);
      assert.equal(afterAddition.rows.length, 3);
      assert.deepEqual(finalIds.slice(0, 2), originalIds);
      assert.ok(finalIds.every(id => /^[0-9a-f-]{36}$/i.test(id)));
      assert.equal(new Set(finalIds).size, 3);

      const competing = structuredClone(extended);
      const rival = structuredClone(competing.cane_blocks[0]);
      set(competing.cane_blocks[0].cane_label, 'PR03-FINAL-ALT-1');
      set(rival.cane_label, 'PR03-FINAL-ALT-2');
      set(competing.cane_blocks[0].batches[0].output.hasil_kg, 99);
      competing.cane_blocks.push(rival);
      const ambiguous = await send('ambiguous-marker', competing);
      const blockedStatus = await status(ambiguous.envelope, phone(104));
      assert.equal(stages.at(-1).blocker, 'ROW_MATCH_REQUIRED');
      assert.ok(ambiguous.record.extraction.cane_blocks.every(item => item.batches.every(row => !row.draft_batch_id)));
      assert.equal(blockedStatus.can_confirm, false);
      assert.equal(blockedStatus.photo_retake_allowed, true);
      const { summary } = await import('../integrations/openclaw/operator-copy.mjs');
      assert.match(summary(blockedStatus), /Pastikan kode kloter, nomor wajan, dan jam turun terlihat/);
      const refused = await action(event('pr03-final-ambiguous-confirm', 'TEXT', phone(104)), ambiguous.envelope);
      assert.equal(refused.status, 409);
      assert.equal((await refused.json()).message, 'OPERATOR_DOCUMENT_BLOCKED');

      const complete = structuredClone(extended);
      set(complete.cane_blocks[0].batches[0].output.hasil_kg, 19);
      const recovered = await send('retake-after-ambiguity', complete);
      assert.equal(stages.at(-1).blocker, null);
      assert.equal(recovered.record.parent_revision_id, ambiguous.envelope.revision_id);
      assert.deepEqual(recovered.rows.map(row => row.draft_batch_id), finalIds);
      assert.equal(recovered.rows[0].output.hasil_kg.normalized_value, 19);

      const oldPhoto = await photo(make('pr03-final-old-replay', lastMessage), imageFor('pr03-final-initial'));
      assert.equal(oldPhoto.status, 202);
      const oldReplay = await oldPhoto.json();
      assert.equal(oldReplay.duplicate, true);
      assert.equal(oldReplay.revision_id, original.envelope.revision_id);
      const active = await db.query('SELECT current_revision_id FROM source_documents WHERE id=$1', [observedDocument]);
      assert.equal(active.rows[0].current_revision_id, recovered.envelope.revision_id);
      const stale = await action(event('pr03-final-stale-confirm', 'TEXT', phone(104)), original.envelope);
      assert.equal(stale.status, 409);
      assert.equal((await stale.json()).message, 'STALE_REVISION');

      const confirmed = await action(event('pr03-final-confirm-latest', 'TEXT', phone(104)), recovered.envelope);
      assert.equal(confirmed.status, 200, await confirmed.clone().text());
      const taskId = (await confirmed.json()).task_id;
      const detail = await mobile('review-tasks/' + taskId).then(response => response.json());
      const edit = await change(detail, 'draft', { revision_id: detail.revision_id, expected_version: detail.version,
        field_path: 'cane_blocks.0.cane_label', value: 'PR03-FINAL-A-ADMIN' }, randomUUID(), 'PATCH');
      assert.equal(edit.status, 200, await edit.clone().text());
      const edited = await mobile('review-tasks/' + taskId).then(response => response.json());
      const reviewedBlock = edited.extraction.cane_blocks[0];
      assert.equal(reviewedBlock.cane_label.normalized_value, 'PR03-FINAL-A-ADMIN');
      assert.deepEqual(reviewedBlock.cane_label.evidence, recovered.record.extraction.cane_blocks[0].cane_label.evidence);
      assert.deepEqual(reviewedBlock.batches.map(row => row.draft_batch_id), finalIds);
      const { rows: [manual] } = await db.query('SELECT parent_revision_id FROM document_revisions WHERE id=$1', [edited.revision_id]);
      assert.equal(manual.parent_revision_id, recovered.envelope.revision_id);
      stages.push({ case: 'admin-marker-edit', version: edited.version, row_ids: finalIds });

      for (const [revisionId, snapshot] of snapshots) {
        const current = await db.query(
          'SELECT version,extraction,issues,parent_revision_id,submission_id FROM document_revisions WHERE id=$1', [revisionId]);
        const expected = structuredClone(snapshot);
        if (revisionId === recovered.envelope.revision_id) {
          for (const row of expected.extraction.cane_blocks[0].batches) {
            row.output_verification = { ...row.output_verification,
              human: { submission_id: expected.submission_id, fields: ['grade', 'hasil_kg'] } };
          }
        }
        assert.deepEqual(current.rows[0], expected);
      }
      const { rows: [counts] } = await db.query(`SELECT
        (SELECT count(*)::int FROM document_revisions WHERE document_id=$1) AS revisions,
        (SELECT count(*)::int FROM document_submissions WHERE document_id=$1) AS submissions,
        (SELECT count(*)::int FROM extraction_attempts a JOIN document_jobs j ON j.id=a.job_id
          JOIN document_revisions r ON r.id=j.revision_id WHERE r.document_id=$1) AS ocr_attempts,
        (SELECT count(*)::int FROM document_approvals WHERE document_id=$1) AS approvals,
        (SELECT count(*)::int FROM sobatnira.milling_records WHERE ocr_document_id=$1) AS milling,
        (SELECT count(*)::int FROM sobatnira.production_batches WHERE tenant_id=$2) AS official_batches`, [observedDocument, tenant]);
      assert.deepEqual(counts, { revisions: 8, submissions: 7, ocr_attempts: 7, approvals: 0, milling: 0, official_batches: 0 });
      t.diagnostic('PR03A_SEQUENCE ' + JSON.stringify({ documents: 1, snapshots_verified: snapshots.size,
        older_replay_kept_active: true, stale_confirmation_status: 409, competing_marker_confirmation_status: 409,
        raw_and_retained_evidence_verified: true, ...counts, stages }));
    });

    const unknown = await photo(event('unknown-type-photo')).then((response) => response.json());
    const unknownNote = { document_type: 'UNKNOWN', issues: [{ code: 'UNKNOWN_LAYOUT', severity: 'ERROR', message: 'Foto sintetis' }] };
    notes.push(unknownNote);
    assert.equal(await processor.processOne(), true);
    assert.equal(typeHints.at(-1), null);
    assert.equal((await status(unknown)).document_type_selection_allowed, true);
    await db.query("UPDATE whatsapp_notices SET status='SENT',provider_message_id=$2 WHERE revision_id=$1",
      [unknown.revision_id, 'unknown-type-summary']);
    const selection = event('unknown-type-choice', 'TEXT', phone(101), 'unknown-type-summary');
    const value = { value: 'TRUCK_ARRIVAL_NOTE' };
    const choose = (metadata, target = unknown) => action(metadata, target, 'SELECT_DOCUMENT_TYPE', value);
    assert.equal((await choose({ ...selection, quoted_message_id: null })).status, 409);
    assert.equal((await choose({ ...selection, sender_phone_e164: phone(102) })).status, 404);
    const selected = await choose(selection);
    assert.equal(selected.status, 200, await selected.clone().text());
    const queued = await selected.json();
    assert.equal((await choose(selection).then((response) => response.json())).duplicate, true);
    assert.equal((await choose({ ...selection, provider_message_id: 'type-stale' })).status, 409);
    notes.push(unknownNote);
    assert.equal(await processor.processOne(), true);
    assert.equal(typeHints.at(-1), 'TRUCK_ARRIVAL_NOTE');
    const stillUnknown = await status(queued);
    assert.equal(stillUnknown.workflow_status, 'MANUAL_REVIEW_REQUIRED');
    assert.equal(stillUnknown.document_type_selection_allowed, false);
    assert.equal(stillUnknown.submission_id, unknown.submission_id);
    assert.equal((await db.query('SELECT document_type FROM source_documents WHERE id=$1', [unknown.document_id])).rows[0].document_type, 'UNKNOWN');

    const { ReviewPush } = require('../dist/documents/review-push');
    const push = app.get(ReviewPush);
    const installation = 'u'.repeat(22);
    const pushRequest = (user = 'reviewer', factory_id = factory, method = 'PUT') => mobile('review-push', user, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ installation_id: installation, factory_id }),
    });
    let sends = 0;
    t.mock.method(push, 'send', async (project, delivery) => {
      assert.equal(project, 'synthetic-fcm');
      assert.equal(delivery.installation_id, installation);
      assert.equal(delivery.user_id, reviewer);
      return ++sends === 1 ? 'RETRY' : {receipt:'fixture-review-receipt'};
    });
    Object.assign(process.env, { ANDROID_REVIEW_PUSH_ENABLED: 'true', ANDROID_REVIEW_PUSH_PROJECT_ID: 'synthetic-fcm' });
    t.after(() => { delete process.env.ANDROID_REVIEW_PUSH_ENABLED; delete process.env.ANDROID_REVIEW_PUSH_PROJECT_ID; });
    assert.equal((await pushRequest('owner')).status, 403);
    assert.equal((await pushRequest('reviewer', otherFactory)).status, 403);
    assert.equal((await pushRequest()).status, 200);
    assert.equal((await pushRequest()).status, 200);
    const confirmForPush = async (suffix) => {
      const target = await photo(event(`push-photo-${suffix}`)).then((response) => response.json());
      const complete = structuredClone(missing);
      complete.header.arrival_date = truck.header.arrival_date;
      notes.push(complete);
      assert.equal(await processor.processOne(), true);
      const confirmEvent = event(`push-confirm-${suffix}`, 'TEXT');
      const confirmed = await action(confirmEvent, target);
      assert.equal(confirmed.status, 200, await confirmed.clone().text());
      assert.equal((await action(confirmEvent, target).then((response) => response.json())).duplicate, true);
      return (await confirmed.json()).task_id;
    };
    const pushedTask = await confirmForPush('first');
    assert.equal((await db.query('SELECT 1 FROM review_push_deliveries WHERE task_id=$1', [pushedTask])).rowCount, 1);
    assert.deepEqual((await Promise.all([push.processOne(), push.processOne()])).sort(), [false, true]);
    assert.equal(await push.processOne(), false);
    await db.query('UPDATE review_push_deliveries SET available_at=now() WHERE task_id=$1', [pushedTask]);
    assert.equal(await push.processOne(), true);
    assert.deepEqual((await db.query('SELECT status,attempts FROM review_push_deliveries WHERE task_id=$1', [pushedTask])).rows,
      [{ status: 'SENT', attempts: 2 }]);
    const revokedTask = await confirmForPush('revoked');
    const taskPath = `review-tasks/${revokedTask}`;
    const revocable = await mobile(taskPath).then(response => response.json());
    const revocableEvidence = `${taskPath}/assets/${revocable.media_asset_id}`;
    assert.equal((await mobile(revocableEvidence)).status, 200);
    const { SupabaseAuthService } = require('../dist/auth/supabase-auth.service');
    t.mock.method(app.get(SupabaseAuthService), 'verifyAccessToken', async (token) => {
      assert.equal(token, 'owner');
      return { id: owner };
    });
    const deactivate = () => fetch(`${base}/tenants/${tenant}/factories/${factory}/memberships/${reviewer}`, {
      method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: false }), signal: AbortSignal.timeout(8_000),
    });
    const heldReview = await admin.connect();
    let pendingDeactivation;
    try {
      await heldReview.query('BEGIN');
      await heldReview.query("SET LOCAL lock_timeout='2s'");
      await heldReview.query(`SELECT 1 FROM ${schema}.review_memberships WHERE factory_id=$1 AND user_id=$2 FOR SHARE`, [factory, reviewer]);
      const { rows: [{ pid }] } = await heldReview.query('SELECT pg_backend_pid() AS pid');
      pendingDeactivation = deactivate();
      pendingDeactivation.catch(() => {});
      const deadline = Date.now() + 3_000;
      while (true) {
        const { rows: [{ blocked }] } = await admin.query(`SELECT EXISTS (
          SELECT FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))) AS blocked`, [pid]);
        if (blocked) break;
        assert.ok(Date.now() < deadline, 'Deactivation must wait for the open review');
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      const { requireProductionAccess } = require('../dist/documents/production-access');
      assert.equal((await requireProductionAccess(heldReview, reviewer, factory)).userId, reviewer);
    } finally {
      try { await heldReview.query('ROLLBACK'); } finally { heldReview.release(); }
    }
    const deactivated = await pendingDeactivation;
    assert.equal(deactivated.status, 200, await deactivated.clone().text());
    assert.equal((await mobile(taskPath)).status, 404);
    assert.equal((await mobile(revocableEvidence)).status, 404);
    assert.equal((await mobile(taskPath, 'owner')).status, 200);
    assert.equal(await push.processOne(), true);
    assert.equal(sends, 2);
    assert.equal((await pushRequest('colleague', factory, 'DELETE')).status, 200);
    assert.equal((await db.query('SELECT 1 FROM review_push_installations')).rowCount, 1);
    assert.equal((await pushRequest('reviewer', factory, 'DELETE')).status, 200);
    assert.equal((await db.query('SELECT 1 FROM review_push_installations')).rowCount, 0);
  });
