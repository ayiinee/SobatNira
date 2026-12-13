const {prepareIsolatedOcrCache}=require('../helpers/isolated-ocr-migrations.cjs');
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { mkdtemp, readFileSync, rmSync } = require('node:fs');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { promisify } = require('node:util');
const { Pool } = require('pg');
const { createApplication } = require('../../dist/application.js');
const { Database } = require('../../dist/documents/database.js');
const { DocumentProcessor } = require('../../dist/documents/processing.js');
const { fields } = require('../../dist/documents/contracts.js');

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADklEQVQImWP4DwYMEAoAU7oL9W/sIDEAAAAASUVORK5CYII=', 'base64');
const example = name => JSON.parse(readFileSync(resolve(__dirname, '../../../../docs/ai/examples', `${name}.example.json`), 'utf8'));
const weights = new Set(['net_weight_kg', 'isi_kg', 'isi_previous_kg', 'tambah_kg', 'hasil_kg']);

// A field as PaddleOCR returns it; null is a cell without writing.
function cell(key, value, status) {
  return { raw_value: value === null ? null : String(value), normalized_value: status && status !== 'READ' ? null : value,
    status: status ?? (value === null ? 'BLANK' : 'READ'), source: 'PADDLE_OCR',
    unit: weights.has(key) ? 'kg' : key === 'gamping' ? 'CUSTOM_MEASURE' : null, confidence: value === null ? null : .99, evidence: [] };
}
const group = values => Object.fromEntries(Object.entries(values).map(([key, value]) =>
  [key, value && typeof value === 'object' ? value : cell(key, value)]));

function truckNote({ date = '2026-11-16', supplier = 'Kebun Makmur', weight = 9500, type = 'BL', brix = 18.5, vehicle = 'TEST 001' } = {}) {
  const note = example('truck-arrival-note');
  note.header = group({ arrival_date: date, supplier_name: supplier, vehicle_number: vehicle, brix, net_weight_kg: weight, cane_type: type });
  return note;
}

// sections: [{ slot, sticker: [date, supplier, weight, type, brix], rows: [[pan, time, hasil, grade, isi, over]] }]
function pageNote(sections, date = '2026-11-16') {
  const note = example('production-note-progressive-update');
  note.issues = [];
  note.unmapped_columns = [];
  note.header = group({ production_date: date, shift: 'PAGI', chef: 'TONO' });
  note.cane_blocks = sections.map(({ slot, sticker, rows, section }, index) => {
    const [received, supplier, weight, type = 'BL', brix = 18.5] = sticker;
    const text = [received, supplier, weight, type].filter(value => value !== null).join(' ');
    return { block_reference: `BLOCK-${index + 1}`, slot: slot ?? index + 1,
      cane_label: cell('cane_label', text || null, text ? 'AMBIGUOUS' : 'ILLEGIBLE'),
      kloter_match: { status: 'NOT_ATTEMPTED', candidate_kloter_id: null, match_method: 'NONE' },
      section: group(section ?? { production_date: date, shift: 'PAGI', chef: 'TONO' }),
      sticker: group({ receipt_date: received, supplier_name: supplier, brix, cane_type: type, net_weight_kg: weight }),
      batches: rows.map(([pan, time, hasil, grade = 'AP', isi = 115, over = {}], row) => ({ row_reference: `ROW-${row + 1}`, slot: over.slot ?? row + 1,
        pan_number: cell('pan_number', pan), brix: cell('brix', 18), brix_measurement_stage: 'UNKNOWN',
        cooking: group({ isi_kg: isi, gamping: '1/2', jam_turun: time, ...over.cooking }),
        output: group({ grade, hasil_kg: hasil, tambah_kg: 25, ...over.output }), unmapped_cells: [] })) };
  });
  return note;
}

/** The whole document flow on a private schema, with a fake OCR service that answers with the queued notes. */
async function documentFixture(t) {
  const schema = `sobatnira_blueprint_${randomUUID().replaceAll('-', '')}`;
  const admin = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  await admin.query(`CREATE SCHEMA ${schema}`);
  const connection = new URL(process.env.TEST_DATABASE_URL);
  connection.searchParams.set('options', `-c search_path=${schema}`);
  const folder = await promisify(mkdtemp)(join(tmpdir(), 'sobatnira-blueprint-'));
  const token = 'synthetic-adapter-test-token-0000000';
  Object.assign(process.env, { DATABASE_URL: connection.toString(), DOCUMENT_WORKER_ENABLED: 'false', DOCUMENT_MEDIA_DIR: folder,
    WHATSAPP_ADAPTER_INTERNAL_TOKEN: token, AI_SERVICE_INTERNAL_TOKEN: 'synthetic-ai-test', SUPABASE_ANON_KEY: 'synthetic-key' });
  const [tenant, factory, reviewer, owner] = Array.from({ length: 4 }, () => randomUUID());
  const notes = [], requests = [];
  let base;
  const upstream = createServer(async (request, response) => {
    if (request.url === '/auth/v1/user') {
      // Any user id can be the token; 'reviewer' and 'owner' are the two people of the fixture.
      const bearer = request.headers.authorization.slice('Bearer '.length);
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: { reviewer, owner }[bearer] ?? bearer, aud: 'authenticated' }));
      return;
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const input = JSON.parse(Buffer.concat(chunks));
    requests.push(input);
    const photo = Buffer.from(await (await fetch(`${base}/internal/v1/ocr/media/${input.image.object_key}`,
      { headers: { 'X-Internal-Service-Token': 'synthetic-ai-test' } })).arrayBuffer());
    const note = structuredClone(notes.shift());
    if (!note) {
      response.writeHead(422).end();
      return;
    }
    for (const [, field] of fields(note)) for (const item of field.evidence) item.asset_id = input.image.asset_id;
    const { request_id, document_id, submission_id, revision_id, schema_version } = input;
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ request_id, document_id, submission_id,
      revision_id, schema_version, document_type: note.document_type, source_asset_id: input.image.asset_id, status: 'COMPLETED',
      issues: [], extraction: note, processing: { ocr_engine: 'SYNTHETIC', started_at: '2026-11-16T03:30:00Z', duration_ms: 0,
        source_sha256: createHash('sha256').update(photo).digest('hex') } }));
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  process.env.AI_SERVICE_BASE_URL = process.env.SUPABASE_URL = `http://127.0.0.1:${upstream.address().port}`;
  const app = await createApplication({ envFile: false, env: { LOG_LEVEL: 'silent', DATABASE_URL: process.env.DATABASE_URL,
    SUPABASE_URL: process.env.SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY: 'synthetic-key' } });
  // Registered before any setup step that can fail, so a failed setup never leaves the server or pools open.
  t.after(async () => {
    await app.close();
    await new Promise(done => upstream.close(done));
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.query('BEGIN');
    await admin.query(`DELETE FROM sobatnira.batch_grade_results WHERE batch_id IN
      (SELECT id FROM sobatnira.production_batches WHERE tenant_id=$1)`, [tenant]);
    for (const table of ['report_exports', 'owner_targets', 'production_batches', 'whatsapp_unanswered', 'whatsapp_requests', 'whatsapp_deliveries', 'whatsapp_messages', 'whatsapp_news',
      'whatsapp_links', 'stock_reconciliations', 'production_audit_events', 'juice_reservations', 'sugarcane_stock_movements',
      'juice_stock_movements', 'milling_records', 'lot_closures', 'intake_records', 'lots', 'suppliers', 'factory_memberships',
      'tenant_memberships', 'factories']) await admin.query(`DELETE FROM sobatnira.${table} WHERE tenant_id=$1`, [tenant]);
    await admin.query('DELETE FROM sobatnira.tenants WHERE id=$1', [tenant]);
    await admin.query('DELETE FROM auth.users WHERE id=ANY($1)', [[reviewer, owner]]);
    await admin.query('COMMIT');
    await admin.end();
    rmSync(folder, { recursive: true, force: true });
  });
  const db = app.get(Database);
  await prepareIsolatedOcrCache(db);
  await db.migrate();
  for (const user of [reviewer, owner]) {
    await admin.query("INSERT INTO auth.users(id,aud,role,email) VALUES ($1,'authenticated','authenticated',$2)", [user, `${user}@example.invalid`]);
  }
  await admin.query("INSERT INTO sobatnira.tenants(id,name) VALUES ($1,'Synthetic blueprint tenant')", [tenant]);
  await admin.query("INSERT INTO sobatnira.factories(id,tenant_id,name) VALUES ($1,$2,'Synthetic factory')", [factory, tenant]);
  for (const [user, role] of [[reviewer, 'admin'], [owner, 'owner']]) {
    await admin.query('INSERT INTO sobatnira.tenant_memberships(tenant_id,user_id) VALUES ($1,$2)', [tenant, user]);
    await admin.query('INSERT INTO sobatnira.factory_memberships(tenant_id,factory_id,user_id,role) VALUES ($1,$2,$3,$4)', [tenant, factory, user, role]);
  }
  await db.query("INSERT INTO review_memberships (user_id,factory_id,role) VALUES ($1,$2,'ADMIN')", [reviewer, factory]);
  const phones = ['+12025550101', '+12025550102'];
  for (const [index, phone] of phones.entries()) {
    await db.query('INSERT INTO operator_contacts (factory_id,display_name,phone_e164,active) VALUES ($1,$2,$3,true)',
      [factory, `Operator ${index + 1}`, phone]);
  }
  const suppliers = {};
  for (const name of ['Kebun Makmur', 'Kebun Mukmin', 'Kebun Rejo']) {
    suppliers[name] = randomUUID();
    await admin.query('INSERT INTO sobatnira.suppliers(id,tenant_id,name) VALUES ($1,$2,$3)', [suppliers[name], tenant, name]);
  }

  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();

  const processor = app.get(DocumentProcessor);
  let sequence = 0;
  const event = (kind, { at = '2026-11-16T03:30:00Z', operator = 0, quoted = null, caption = null } = {}) => ({ provider: 'BAILEYS',
    provider_message_id: `blueprint-${++sequence}`, chat_id: `CHAT-${operator}`, sender_phone_e164: phones[operator],
    provider_timestamp: at, message_type: kind, quoted_message_id: quoted, caption });
  const headers = metadata => ({ 'X-Internal-Service-Token': token, 'Idempotency-Key': `baileys:${metadata.provider_message_id}` });
  const status = (target, operator = 0) => fetch(`${base}/internal/v1/whatsapp/documents/${target.document_id}/revisions/${target.revision_id}`,
    { headers: { 'X-Internal-Service-Token': token, 'X-Operator-Phone': phones[operator] } }).then(response => response.json());
  const mobile = async (path, method = 'GET', body) => {
    const response = await fetch(`${base}/api/v1/mobile/${path}`, { method, headers: { Authorization: 'Bearer reviewer',
      ...(body ? { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() } : {}) }, body: body && JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const act = async (target, action = 'CONFIRM', extra = {}, options = {}) => {
    const metadata = event('TEXT', options);
    const response = await fetch(`${base}/internal/v1/whatsapp/text-events`, { method: 'POST',
      headers: { ...headers(metadata), 'Content-Type': 'application/json' }, body: JSON.stringify({ event: metadata,
        action: { action, document_id: target.document_id, revision_id: target.revision_id, ...extra } }) });
    return { status: response.status, body: await response.json() };
  };
  const read = async note => {
    notes.push(note);
    assert.equal(await processor.processOne(), true);
  };
  const send = async (note, options = {}) => {
    const metadata = event('IMAGE', options);
    const form = new FormData();
    form.append('event', JSON.stringify(metadata));
    form.append('media', new Blob([png, Buffer.from(metadata.provider_message_id)], { type: 'image/png' }), 'synthetic.png');
    const response = await fetch(`${base}/internal/v1/whatsapp/inbound`, { method: 'POST', body: form, headers: headers(metadata) });
    assert.equal(response.status, 202, await response.clone().text());
    const accepted = await response.json();
    await read(note);
    return { ...accepted, message_id: metadata.provider_message_id };
  };
  const quoted = message => fetch(`${base}/internal/v1/whatsapp/quoted-context`, {
    headers: { 'X-Internal-Service-Token': token, 'X-Operator-Phone': phones[0],
      'X-Chat-Id': 'CHAT-0', 'X-Quoted-Message-Id': message } }).then(response => response.json());
  const task = async target => {
    const { body } = await mobile('review-tasks?status=PENDING_VALIDATION&page_size=100');
    return body.items.find(item => item.document_id === target.document_id);
  };
  // Business routes of the app, as one of the two people.
  const api = async (path, { as = 'reviewer', method = 'GET', body, at = factory } = {}) => {
    const response = await fetch(`${base}/tenants/${tenant}/factories/${at}/${path}`, { method, headers: { Authorization: `Bearer ${as}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
    const content = await response.text();
    return { status: response.status, body: content ? JSON.parse(content) : null };
  };
  // Routes the WhatsApp bridge calls.
  const bridge = async (path, body, options = {}) => {
    const response = await fetch(`${base}/internal/v1/whatsapp/${path}`, { method: 'POST', headers: { 'X-Internal-Service-Token': token,
      'Content-Type': 'application/json', 'X-Sobatnira-Dispatch-Protocol': '2', ...options.headers }, body: JSON.stringify(body ?? {}) });
    return { status: response.status, body: await response.json() };
  };
  return { app, schema, base, token, phones, api, bridge, owner, admin, db, tenant, factory, reviewer, suppliers, requests, send, read, quoted, act, status, mobile, task, processor };
}

module.exports = { cell, documentFixture, pageNote, truckNote };
