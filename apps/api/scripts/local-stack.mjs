import { createServer } from 'node:http';
import { execFile, spawn } from 'node:child_process';
import { randomUUID, randomBytes } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { Pool } from 'pg';
import plugin, { createBridge } from '../integrations/openclaw/index.mjs';
import database from '../dist/documents/database.js';
import migrations from '../dist/database/migrations.js';
import { startLocalWeb } from './local-web.mjs';
import { runAcceptanceBrowser } from './acceptance-browser.mjs';

const root = resolve(import.meta.dirname, '../../..');
const scratch = resolve(root, '.tmp/local-ai');
const staging = resolve(scratch, 'staging');
const local = new URL(process.env.LOCAL_DATABASE_URL ?? 'postgres://postgres:sobatnira-local@127.0.0.1:55437/postgres');
if (!['127.0.0.1','localhost','[::1]'].includes(local.hostname) || !['postgres:', 'postgresql:'].includes(local.protocol)) {
  throw new Error('LOCAL_DATABASE_URL harus menunjuk PostgreSQL lokal');
}
const schema = 'sobatnira_local';
const scoped = new URL(local);
scoped.searchParams.set('options', `-c search_path=${schema}`);
const factory = '10000000-0000-4000-8000-000000000001';
const admin = '10000000-0000-4000-8000-000000000002';
const outsider = '10000000-0000-4000-8000-000000000003';
const outsideFactory = '10000000-0000-4000-8000-000000000004';
const tenant = '10000000-0000-4000-8000-000000000005';
const supplier = '10000000-0000-4000-8000-000000000006';
const owner = '10000000-0000-4000-8000-000000000007';
const layoutSmoke = process.argv.includes('--ocr-layout-smoke');
const ocrOnly = layoutSmoke || process.argv.includes('--ocr-smoke');
const pageOnly = process.argv.includes('--page-smoke');
const acceptanceBrowser = process.argv.includes('--acceptance-browser');
const acceptance = acceptanceBrowser || process.argv.includes('--acceptance');
const acceptanceOutput = acceptanceBrowser ? resolve(root, process.env.LOCAL_ACCEPTANCE_OUTPUT_DIR ??
  `output/playwright/acceptance-${randomUUID()}`) : null;
const runSmoke = acceptance || ocrOnly || process.argv.includes('--smoke');
const lotFixtures = (runSmoke ? ['A', 'B'] : []).map((label, index) => {
  const id = acceptance ? `10000000-0000-4000-8000-00000000001${index}` : randomUUID();
  return { id, label: `DEMO-${label}`, code: `OCR-${label}-${acceptance ? 'UJI' : id.slice(0, 8)}` };
});
const phone = (suffix) => '+' + [1, 202, 555, String(suffix).padStart(4, '0')].join('');
const authKey = 'local-synthetic-publishable';
const users = { 'admin@example.invalid': admin, 'owner@example.invalid': owner, 'other@example.invalid': outsider };
const userTokens = Object.fromEntries(Object.keys(users).map((key) => [key, randomBytes(32).toString('hex')]));
const clearProviders = ['GEMINI_API_KEY','GEMINI_VISION_MODEL','OPENROUTER_API_KEY','OPENROUTER_AGENT_MODEL',
  'OPENROUTER_ALLOWED_PROVIDERS','OPENROUTER_AGENT_FALLBACK_MODEL','R2_ENDPOINT','R2_BUCKET_NAME','R2_BUCKET','R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID','R2_SECRET_ACCESS_KEY','DATABASE_SSL_CA_FILE','REDIS_URL','SUPABASE_SECRET_KEY','BATCH_API_BASE_URL',
  'ANDROID_REVIEW_PUSH_ENABLED','ANDROID_REVIEW_PUSH_PROJECT_ID','GOOGLE_APPLICATION_CREDENTIALS'];
for (const key of clearProviders) process.env[key] = '';
const serveWeb = process.argv.includes('--web');
if (acceptance && (!serveWeb || ocrOnly || !process.env.LOCAL_DATABASE_URL)) {
  throw new Error('--acceptance membutuhkan --web dan LOCAL_DATABASE_URL untuk database uji baru');
}
const ports = { api: +(process.env.LOCAL_API_PORT ?? 3000), ai: +(process.env.LOCAL_AI_PORT ?? (serveWeb ? 8001 : 8000)), auth: +(process.env.LOCAL_AUTH_PORT ?? 8077) };
const url = (port) => `http://127.0.0.1:${port}`;
const webPort = +(process.env.LOCAL_WEB_PORT ?? (serveWeb ? 8000 : 8080));
if (!Number.isInteger(webPort) || webPort < 1 || webPort > 65535) throw new Error('LOCAL_WEB_PORT tidak valid');
if (serveWeb && Object.values(ports).includes(webPort)) throw new Error('Port web harus berbeda dari port layanan internal');
const webOrigin = url(webPort);
const webDirectory = resolve(root, process.env.LOCAL_WEB_DIRECTORY ?? 'apps/mobile/build/web');
Object.assign(process.env, { SOBATNIRA_MODE: 'local', NODE_ENV: 'development', DATABASE_URL: scoped.href,
  API_HOST: '127.0.0.1', API_PORT: String(ports.api), DOCUMENT_WORKER_ENABLED: 'true',
  LOG_LEVEL: process.env.LOCAL_LOG_LEVEL ?? 'info', CORS_ORIGINS: `${webOrigin},http://localhost:${webPort}`,
  AI_BASE_URL: url(ports.ai), AI_SERVICE_BASE_URL: url(ports.ai), OCR_MEDIA_BASE_URL: url(ports.api), DOCUMENT_MEDIA_DIR: resolve(scratch,'media'),
  SUPABASE_URL: url(ports.auth), SUPABASE_PUBLISHABLE_KEY: authKey, SOBATNIRA_API_URL: url(ports.api),
  AI_SERVICE_INTERNAL_TOKEN: randomBytes(32).toString('hex'), WHATSAPP_ADAPTER_INTERNAL_TOKEN: randomBytes(32).toString('hex') });
if (acceptanceBrowser) {
  process.env.OWNER_AGENT_ENABLED = 'true';
  process.env.REPORT_EXPORT_ENABLED = 'true';
}

const db = new database.Database();
const children = [];
let service;
let handler;
let authServer;
let webServer;
let stopping = false;
const receipts = [];

function child(binary, args, cwd) {
  const process = spawn(binary, args, { cwd, stdio: 'inherit' });
  process.on('error', () => console.error('Program lokal tidak dapat dijalankan. Periksa Node/uv dan PATH.'));
  children.push(process);
  return process;
}

function requireExit(proc, message) {
  return new Promise((resolve, reject) => proc.once('error', () => reject(new Error(message)))
    .once('exit', (code) => code === 0 ? resolve() : reject(new Error(message))));
}

async function boot() {
  if (serveWeb) {
    const bundle = await readFile(resolve(webDirectory, 'main.dart.js'), 'utf8').catch(() => '');
    if (!bundle.includes(webOrigin)) throw new Error(`Build Flutter untuk ${webOrigin} belum tersedia. Ikuti panduan mode lokal di docs/ai/README.md.`);
  }
  await mkdir(staging, { recursive: true });
  const initial = new Pool({ connectionString: local.href, connectionTimeoutMillis: 5_000 });
  try {
    if (acceptance) {
      const { rows: [existing] } = await initial.query(`SELECT to_regnamespace('sobatnira') IS NOT NULL
        OR to_regnamespace('sobatnira_local') IS NOT NULL AS initialized`);
      if (existing.initialized) throw new Error('Gunakan database PostgreSQL kosong untuk --acceptance');
    }
    await initial.query(`CREATE SCHEMA IF NOT EXISTS ${schema};
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      END $$;
      CREATE SCHEMA IF NOT EXISTS auth;
      CREATE TABLE IF NOT EXISTS auth.users(id uuid PRIMARY KEY, aud text, role text, email text)`);
    const client = await initial.connect();
    try { await migrations.applyMigrations(client); }
    finally { client.release(); }
  } finally { await initial.end(); }
  await db.migrate();
  await db.transaction(async (client) => {
    for (const [email, id] of Object.entries(users)) {
      await client.query(`INSERT INTO auth.users (id,aud,role,email)
        VALUES ($1,'authenticated','authenticated',$2) ON CONFLICT (id) DO NOTHING`, [id, email]);
    }
    await client.query("INSERT INTO sobatnira.tenants (id,name) VALUES ($1,'Tenant Demo') ON CONFLICT DO NOTHING", [tenant]);
    await client.query("INSERT INTO sobatnira.factories (id,tenant_id,name) VALUES ($1,$2,'Pabrik Demo') ON CONFLICT DO NOTHING",
      [factory, tenant]);
    await client.query("INSERT INTO sobatnira.factories (id,tenant_id,name) VALUES ($1,$2,'Pabrik Pembanding') ON CONFLICT DO NOTHING",
      [outsideFactory, tenant]);
    await client.query('INSERT INTO sobatnira.tenant_memberships (tenant_id,user_id) VALUES ($1,$2),($1,$3),($1,$4) ON CONFLICT DO NOTHING',
      [tenant, admin, owner, outsider]);
    await client.query(`INSERT INTO sobatnira.factory_memberships (tenant_id,factory_id,user_id,role)
      VALUES ($1,$2,$3,'admin'),($1,$2,$4,'owner'),($1,$5,$6,'admin') ON CONFLICT DO NOTHING`,
      [tenant, factory, admin, owner, outsideFactory, outsider]);
    await client.query("INSERT INTO sobatnira.suppliers (id,tenant_id,name) VALUES ($1,$2,'PEMASOK DEMO') ON CONFLICT DO NOTHING",
      [supplier, tenant]);
    for (const lot of lotFixtures) {
      await client.query(`INSERT INTO sobatnira.lots (id,tenant_id,factory_id,supplier_id,received_at,display_code)
        VALUES ($1,$2,$3,$4,'2026-11-16T01:00:00Z',$5)`, [lot.id, tenant, factory, supplier, lot.code]);
    }
  });
  await db.query(`INSERT INTO operator_contacts (factory_id,phone_e164,display_name,active)
    VALUES ($1,$2,'Operator Demo',true),($1,$3,'Operator Demo nonaktif',false) ON CONFLICT DO NOTHING`, [factory, phone(101), phone(102)]);
  await db.query(`INSERT INTO review_memberships (user_id,factory_id,role)
    VALUES ($1,$2,'ADMIN'),($3,$4,'ADMIN'),($5,$2,'OWNER') ON CONFLICT DO NOTHING`,
    [admin, factory, outsider, outsideFactory, owner]);
  authServer = createServer(async (request, response) => {
    response.setHeader('Access-Control-Allow-Origin', webOrigin);
    response.setHeader('Access-Control-Allow-Headers', 'apikey,content-type');
    response.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    response.setHeader('Content-Type','application/json');
    if (request.method === 'OPTIONS') return response.writeHead(204).end();
    if (request.headers.apikey !== authKey) return response.writeHead(401).end('{}');
    if (request.url === '/auth/v1/settings') return response.end('{}');
    if (request.method === 'POST' && request.url === '/auth/v1/token?grant_type=password') {
      try {
        const parts = [];
        for await (const chunk of request) parts.push(chunk);
        const { email, password } = JSON.parse(Buffer.concat(parts));
        if (Object.hasOwn(users, email) && password === 'sobatnira-demo') return response.end(JSON.stringify({ access_token: userTokens[email] }));
      } catch { return response.writeHead(400).end('{}'); }
    }
    if (request.url === '/auth/v1/user') {
      for (const [email, id] of Object.entries(users)) {
        if (request.headers.authorization === `Bearer ${userTokens[email]}`) return response.end(JSON.stringify({ id, aud: 'authenticated' }));
      }
    }
    response.writeHead(401).end('{}');
  });
  await new Promise((resolve, reject) => authServer.once('error', reject).listen(ports.auth,'127.0.0.1',resolve));
  const uv = process.env.UV_BIN ?? 'uv';
  const ai = resolve(root, 'apps/ai');
  const api = resolve(root, 'apps/api');
  if (acceptance) {
    const files = ['truck.png', 'production.png', 'update.png', 'manual.png'];
    await Promise.all(files.map((file) => copyFile(resolve(ai, 'fixtures/acceptance', file), resolve(staging, file))));
  } else {
    const fixtureOptions = layoutSmoke ? ['--layout-fixtures'] : [];
    await requireExit(child(uv, ['run','--locked','--extra','paddle','python','synthetic_notes.py',staging,...fixtureOptions], ai), 'Pembuatan fixture gagal');
  }
  child(process.execPath, ['dist/main.js'], api);
  child(uv, ['run','--locked','--extra','paddle','uvicorn','main:app','--host','127.0.0.1','--port',String(ports.ai)], ai);
  await waitFor(async () => (await fetch(`${url(ports.api)}/internal/v1/whatsapp/ready`, { signal: AbortSignal.timeout(1_000),
    headers: { 'X-Internal-Service-Token': process.env.WHATSAPP_ADAPTER_INTERNAL_TOKEN },
  })).ok, 'NestJS intake belum siap. Periksa worker, token adapter, dan migration OCR.');
  await waitFor(async () => (await fetch(`${url(ports.ai)}/health`,{ signal: AbortSignal.timeout(1_000) })).ok, 'FastAPI belum aktif');
  const readiness = await fetch(`${url(ports.ai)}/internal/v1/ocr/ready`, { signal: AbortSignal.timeout(120_000),
    headers: { 'X-Internal-Service-Token': process.env.AI_SERVICE_INTERNAL_TOKEN } });
  if (!readiness.ok) throw new Error('PaddleOCR belum siap');
  plugin.register({ config: {}, pluginConfig: { accountId: 'local', mediaDir: staging }, logger: { warn: () => {}, info: console.log },
    on(name, callback) { if (name === 'reply_dispatch') handler = callback; }, registerService(value) { service = value; },
    runtime: { channel: { outbound: { async loadAdapter(channel) {
      assert.equal(channel,'whatsapp');
      return { async sendText(args) {
        assert.equal(args.accountId,'local');
        const receipt = { id: randomUUID(), text: args.text };
        receipts.push(receipt);
        return { messageId: receipt.id };
      } };
    } } } } });
  service.start();
  if (serveWeb) {
    webServer = await startLocalWeb({ directory: webDirectory, webPort, apiPort: ports.api, authPort: ports.auth });
    console.log(`SobatNira aktif di ${webOrigin}`);
  } else {
    console.log(`Mode local aktif. API ${url(ports.api)} | Auth sintetis ${url(ports.auth)}`);
  }
}

async function waitFor(check, message, timeout = 35_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try { const result = await check(); if (result) return result; } catch { /* next poll */ }
    await delay(600);
  }
  throw new Error(message);
}

const body = (id, text, meta = {}) => ({ MessageSid: id, BodyForCommands: text, Timestamp: Date.now(), SenderE164: phone(101), ...meta });
const receive = async (ctx) => {
  let reply;
  const result = await handler({ ctx, originatingChannel: 'whatsapp', originatingAccountId: 'local',
    originatingChatType: 'direct', sendPolicy: 'allow' }, {
    dispatcher: { sendFinalReply: ({ text }) => { reply = text; return true; }, getQueuedCounts: () => ({ final: 1, block: 0, tool: 0 }) },
    recordProcessed() {},
  });
  assert.equal(result.handled, true);
  return reply;
};

async function smoke(ocrOnly = false) {
  const photo = (file, caption = '', meta = {}) => body(randomUUID(), caption, { media: [{ path: resolve(staging, file), contentType: 'image/png' }], ...meta });
  const submitPhoto = async (event) => {
    assert.match(await receive(event), /Foto diterima\. Sedang membaca nota|sudah tercatat/);
    const { rows: [message] } = await db.query('SELECT outcome FROM whatsapp_inbound_messages WHERE provider_message_id=$1', [event.MessageSid]);
    return { document: message.outcome.document_id, revision: message.outcome.revision_id };
  };
  const receiptFor = (target) => waitFor(async () => {
    const { rows: [notice] } = await db.query("SELECT provider_message_id FROM whatsapp_notices WHERE revision_id=$1 AND status='SENT'", [target.revision]);
    return notice && receipts.find(({ id }) => id === notice.provider_message_id);
  }, 'Ringkasan WhatsApp belum dikirim');
  const inactive = await receive(photo('truck.png', '', { SenderE164: phone(102) }));
  assert.match(inactive, /belum aktif/);
  const input = photo('truck.png', 'BARU');
  const first = await submitPhoto(input);
  assert.deepEqual(await submitPhoto(input), first);
  assert.deepEqual(await submitPhoto(photo('truck.png')), first);
  const client = createBridge({ apiUrl: url(ports.api), token: process.env.WHATSAPP_ADAPTER_INTERNAL_TOKEN, mediaDir: staging });
  const ready = (target) => waitFor(async () => {
    const status = await client.status(phone(101), target.document, target.revision);
    return ['EXTRACTED','NEEDS_CLARIFICATION','MANUAL_REVIEW_REQUIRED','FAILED_FINAL'].includes(status.processing_status) && status;
  }, 'OCR belum menyelesaikan nota', 750_000);
  const truck = await ready(first);
  assert.equal(truck.extraction.header.net_weight_kg.normalized_value,1250);
  assert.equal(truck.can_confirm, true);
  assert.match(await receive(body(randomUUID(),'STATUS')), /Nota Kedatangan Truk/);
  const truckReceipt = await receiptFor(first);
  assert.match(await receive(body(randomUUID(),'KONFIRMASI', { ReplyToId: truckReceipt.id })),/masuk antrean/);
  const inspectAttempt = async (target, parser, fallback = undefined) => {
    const { rows: [row] } = await db.query(`SELECT e.envelope, a.sha256, s.media_asset_id, d.current_revision_id
      FROM document_revisions r JOIN source_documents d ON d.id=r.document_id
      JOIN document_submissions s ON s.id=r.submission_id JOIN media_assets a ON a.id=s.media_asset_id
      JOIN document_jobs j ON j.revision_id=r.id JOIN extraction_attempts e ON e.job_id=j.id
      WHERE r.id=$1 AND e.envelope IS NOT NULL ORDER BY e.attempt DESC LIMIT 1`, [target.revision]);
    assert.ok(row);
    assert.equal(row.current_revision_id, target.revision);
    assert.equal(row.envelope.document_id, target.document);
    assert.equal(row.envelope.source_asset_id, row.media_asset_id);
    assert.equal(row.envelope.processing.source_sha256, row.sha256);
    assert.equal(row.envelope.processing.layout_parser, parser);
    assert.equal(row.envelope.processing.layout_fallback, fallback);
    assert.ok(row.envelope.processing.raw_ocr.every(item => item.asset_id === row.media_asset_id));
    return row.envelope;
  };
  const production = photo(layoutSmoke ? 'layout-production.png' : 'production.png', 'BARU');
  const initial = await submitPhoto(production);
  const initialDraft = await ready(initial);
  assert.equal(initialDraft.extraction.cane_blocks.length,2);
  const batchRows = draft => draft.extraction.cane_blocks.flatMap(block => block.batches.map(row => ({
    block: block.block_reference, row: row.row_reference, id: row.draft_batch_id,
    grade: row.output.grade.normalized_value, weight: row.output.hasil_kg.normalized_value,
  })));
  if (layoutSmoke) {
    await inspectAttempt(initial, 'layout-first');
    assert.deepEqual(batchRows(initialDraft).map(row => [row.grade,row.weight]), [['A',25],['B',22]]);
    assert.deepEqual(await submitPhoto(photo('layout-production.png')), initial);
  }
  const botReceipt = await receiptFor(initial);
  const updated = await submitPhoto(photo(layoutSmoke ? 'layout-update.png' : 'update.png', '', { ReplyToId: botReceipt.id }));
  assert.equal(updated.document,initial.document);
  assert.notEqual(updated.revision,initial.revision);
  const updatedDraft = await ready(updated);
  assert.ok(updatedDraft.extraction, `OCR foto lanjutan berakhir dengan status ${updatedDraft.processing_status}`);
  assert.equal(updatedDraft.extraction.cane_blocks[0].batches[0].output.hasil_kg.normalized_value,26);
  const updatedReceipt = await receiptFor(updated);
  assert.match(updatedReceipt.text, /Perubahan pada revisi ini/);
  assert.doesNotMatch(await receive(body(randomUUID(),`KONFIRMASI ${initial.document} ${initial.revision}`)),/masuk antrean/);
  assert.match(await receive(body(randomUUID(),'KONFIRMASI', { ReplyToId: updatedReceipt.id })),/masuk antrean/);
  const repeatedTruck = photo('truck.png');
  assert.deepEqual(await submitPhoto(repeatedTruck), first);
  assert.match(await receive(body(randomUUID(),'STATUS', { ReplyToId: repeatedTruck.MessageSid })), /Nota Kedatangan Truk/);
  if (layoutSmoke) {
    const revision = await inspectAttempt(updated, 'layout-first');
    assert.deepEqual(batchRows(updatedDraft), batchRows(initialDraft).map((row,i) => i === 0 ? { ...row, weight: 26 } : row));
    assert.equal(new Set(batchRows(updatedDraft).map(row => row.id)).size, 2);
    assert.ok(batchRows(updatedDraft).every(row => /^[0-9a-f-]{36}$/i.test(row.id)));
    const legacy = await submitPhoto(photo('production.png', 'BARU'));
    assert.equal((await ready(legacy)).extraction.cane_blocks.length, 2);
    await inspectAttempt(legacy, 'legacy', 'READABLE_BLOCKS_WOULD_BE_LOST');
    const review = await submitPhoto(photo('layout-review.png', 'BARU'));
    const held = await ready(review);
    const reviewAttempt = await inspectAttempt(review, 'layout-first');
    assert.equal(held.processing_status, 'NEEDS_CLARIFICATION');
    assert.ok(reviewAttempt.extraction.cane_blocks.some(block => block.cane_label.status === 'AMBIGUOUS'));
    assert.equal(held.can_confirm, false);
    console.log('PR04A_NATIVE ' + JSON.stringify({ layout: initial, revision: updated, fallback: legacy, held: review,
      stable_rows: batchRows(updatedDraft), revision_source_asset: revision.source_asset_id, duplicate_reused_revision: true }));
  }
  if (!acceptance && !layoutSmoke) {
    const ambiguous = await submitPhoto(photo('ambiguous.png', 'BARU'));
    const ambiguousDraft = await ready(ambiguous);
    const question = ambiguousDraft.pending_question;
    assert.ok(question, `Nota ambigu tidak menghasilkan pertanyaan (${ambiguousDraft.processing_status})`);
    assert.equal(question.field_path,'header.net_weight_kg');
    const ambiguousReceipt = await receiptFor(ambiguous);
    assert.match(ambiguousReceipt.text, /Perlu dicek/);
    assert.doesNotMatch(ambiguousReceipt.text, /KONFIRMASI/);
    assert.match(await receive(body(randomUUID(),'KONFIRMASI', { ReplyToId: ambiguousReceipt.id })), /data yang perlu diperiksa/);
    assert.match(await receive(body(randomUUID(),'JAWAB 1.250', { ReplyToId: ambiguousReceipt.id })), /tanpa pemisah ribuan/);
    assert.match(await receive(body(randomUUID(),'JAWAB 1250', { ReplyToId: ambiguousReceipt.id })), /Jawaban tersimpan/);
    assert.match(await receive(body(randomUUID(),'JAWAB 1250', { ReplyToId: ambiguousReceipt.id })), /ringkasan otomatis yang terbaru/);
    const invalid = await submitPhoto(photo('unreadable.png', 'BARU'));
    const failed = await ready(invalid);
    assert.equal(failed.processing_status,'MANUAL_REVIEW_REQUIRED');
    const invalidReceipt = await receiptFor(invalid);
    const retake = await submitPhoto(photo('truck.png', 'FOTO ULANG', { ReplyToId: invalidReceipt.id }));
    assert.equal(retake.document,invalid.document);
    assert.equal((await ready(retake)).extraction.document_type,'TRUCK_ARRIVAL_NOTE');
  }
  const manual = await submitPhoto(photo('manual.png', 'BARU'));
  assert.equal((await ready(manual)).processing_status,'MANUAL_REVIEW_REQUIRED');
  if (layoutSmoke) {
    assert.equal((await inspectAttempt(manual, 'legacy')).document_type, 'UNKNOWN');
    assert.equal((await inspectAttempt(first, 'legacy')).document_type, 'TRUCK_ARRIVAL_NOTE');
    const { rows: [integrity] } = await db.query(`SELECT
      (SELECT count(*)::int FROM document_submissions WHERE document_id=$1) AS production_submissions,
      (SELECT count(*)::int FROM document_approvals) AS approvals,
      (SELECT count(*)::int FROM sobatnira.production_batches) AS batches,
      (SELECT count(*)::int FROM sobatnira.sugarcane_stock_movements) AS cane,
      (SELECT count(*)::int FROM sobatnira.juice_stock_movements) AS juice,
      (SELECT count(*)::int FROM sobatnira.sugar_stock_movements) AS sugar`, [initial.document]);
    assert.deepEqual(integrity, { production_submissions: 2, approvals: 0, batches: 0, cane: 0, juice: 0, sugar: 0 });
    console.log('PR04A_INTEGRITY ' + JSON.stringify(integrity));
  }
  const taskFor = async ({ revision }) => {
    const { rows } = await db.query('SELECT id FROM admin_review_tasks WHERE revision_id=$1', [revision]);
    assert.equal(rows.length, 1);
    return rows[0].id;
  };
  const [truckTask, manualTask, productionTask] = await Promise.all([first, manual, updated].map(taskFor));
  const browserOrigin = serveWeb ? webOrigin : url(ports.api);
  const reviewPath = `${browserOrigin}/api/v1/mobile/review-tasks/${truckTask}`;
  const reviewFor = (email) => fetch(reviewPath, { signal: AbortSignal.timeout(5_000), headers: {
    Authorization: `Bearer ${userTokens[email]}`,
  } });
  assert.equal((await reviewFor('other@example.invalid')).status, 404);
  assert.equal((await reviewFor('owner@example.invalid')).status, 200);
  if (ocrOnly) {
    console.log('Smoke adapter WhatsApp dan PaddleOCR lulus sampai antrean Pekerjaan.');
    return;
  }
  const [lotA, lotB] = lotFixtures;
  console.log('Smoke adapter + OCR lulus. Selesaikan tiga tugas di Flutter.');
  console.log(`1. Nota Kedatangan Truk ${truckTask} → ${lotA.code}`);
  console.log(`2. Draf manual ${manualTask} → ${lotB.code}`);
  console.log(`3. Nota Produksi ${productionTask} → ${lotA.label} : ${lotA.code} : 90 L, ${lotB.label} : ${lotB.code} : 85 L`);
  const approved = async (tasks, timeout) => waitFor(async () =>
    (await db.query("SELECT count(*)::int AS count FROM admin_review_tasks WHERE id=ANY($1::uuid[]) AND status='VALIDATED'",
      [tasks])).rows[0].count === tasks.length, 'Smoke menunggu validasi dari Flutter', timeout);
  const scopedRequest = async (path, method = 'GET', body, token = userTokens['admin@example.invalid'], factoryId = factory) => {
    const response = await fetch(`${browserOrigin}/tenants/${tenant}/factories/${factoryId}${path}`, { method, headers: { Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(5_000) });
    return { status: response.status, data: await response.json() };
  };
  const code = acceptance ? 'SMOKE-UJI' : `SMOKE-${lotA.id.slice(0, 8)}`;
  const seedDraft = async () => {
    await approved([productionTask], acceptanceOutput ? 120_000 : 600_000);
    const draft = await scopedRequest('/production/batches', 'POST', {
      id: randomUUID(), lotId: lotA.id, code, wokNumber: 1,
      occurredAt: '2026-11-16T10:00:00+07:00', quantityMl: '40000', physicalWeightKg: '25',
      grades: [{ code: 'A', weightKg: '25', pricePerKgRupiah: '20000' }],
    });
    assert.equal(draft.status, 201, JSON.stringify(draft.data));
    console.log(`Draf fixture ${code} siap di Detail Kloter ${lotA.code}.`);
    console.log('Isi biaya Rp100000, Rp20000, Rp5000, Rp0. Reservasi 40 L lalu sahkan batch.');
  };
  const [{ reservationRequestId: browserReservationRequestId, ...browserEvidence }] = await Promise.all([
    acceptanceOutput ? runAcceptanceBrowser(browserOrigin, acceptanceOutput) : Promise.resolve({}),
    seedDraft(),
  ]);
  await approved([truckTask, manualTask], 600_000);
  const { rows: intake } = await db.query(`SELECT i.lot_id,i.ocr_revision_id,s.quantity_delta_kg::text AS weight
    FROM sobatnira.intake_records i JOIN sobatnira.sugarcane_stock_movements s ON s.intake_record_id=i.id
    WHERE i.ocr_document_id=ANY($1::uuid[]) ORDER BY i.ocr_document_id`, [[first.document, manual.document]]);
  assert.equal(intake.length, 2);
  assert.deepEqual(intake.find((row) => row.ocr_revision_id === first.revision), { lot_id: lotA.id, ocr_revision_id: first.revision, weight: '1250' });
  assert.equal(intake.find((row) => row.lot_id === lotB.id)?.weight, '1250');
  console.log('Kedua penerimaan sah dan masing-masing mencatat 1250 kg tebu.');
  const { rows: milling } = await db.query(`SELECT m.ocr_cane_label AS label,m.lot_id,m.ocr_revision_id,
      s.quantity_delta_kg::text AS cane,j.quantity_delta_liters::text AS juice
    FROM sobatnira.milling_records m
    JOIN sobatnira.sugarcane_stock_movements s ON s.milling_record_id=m.id
    JOIN sobatnira.juice_stock_movements j ON j.milling_record_id=m.id
    WHERE m.ocr_document_id=$1 ORDER BY m.ocr_cane_label`, [updated.document]);
  assert.deepEqual(milling, [lotA, lotB].map((lot, index) => ({
    label: lot.label, lot_id: lot.id, ocr_revision_id: updated.revision, cane: '-1250', juice: index === 0 ? '90' : '85',
  })));
  for (const [lot, source] of [[lotA, first], [lotB, manual]]) {
    const response = await fetch(`${url(ports.api)}/tenants/${tenant}/factories/${factory}/lots/${lot.id}`, {
      headers: { Authorization: `Bearer ${userTokens['admin@example.invalid']}` }, signal: AbortSignal.timeout(5_000),
    });
    assert.equal(response.status, 200);
    const detail = await response.json();
    const receipt = intake.find((row) => row.lot_id === lot.id);
    assert.equal(detail.netWeightGrams, '1250000');
    assert.deepEqual(detail.intake.document, {
      source: 'ocr', documentId: source.document, revisionId: receipt.ocr_revision_id, revisionNumber: null,
    });
    assert.deepEqual(detail.milling.document, {
      source: 'ocr', documentId: updated.document, revisionId: updated.revision, revisionNumber: null,
    });
  }
  const summaries = await fetch(`${url(ports.api)}/tenants/${tenant}/factories/${factory}/lots?includeSummary=true&limit=100&q=${lotA.code.slice(4)}`, {
    headers: { Authorization: `Bearer ${userTokens['admin@example.invalid']}` }, signal: AbortSignal.timeout(5_000),
  });
  assert.equal(summaries.status, 200);
  const summary = (await summaries.json()).items.find((item) => item.id === lotA.id);
  assert.equal(summary.netWeightGrams, '1250000');
  assert.equal(summary.juiceProducedLiters, '90');
  const batch = await waitFor(async () => (await db.query(`SELECT id, quantity_ml::text AS volume
      FROM sobatnira.production_batches WHERE lot_id=$1 AND code=$2 AND status='approved'`, [lotA.id, code])).rows[0],
    'Smoke menunggu pengesahan batch dari Flutter', 600_000);
  assert.equal(batch.volume, '40000');
  const reservation = (await db.query(`SELECT request_id, origin_lot_id, quantity_ml::text AS volume
      FROM sobatnira.juice_reservations WHERE batch_id=$1 AND state='consumed'`, [batch.id])).rows;
  assert.deepEqual(
    reservation.map(({ origin_lot_id, volume }) => ({ origin_lot_id, volume })),
    [{ origin_lot_id: lotA.id, volume: '40000' }],
  );
  const [{ request_id: reservationRequestId }] = reservation;
  if (acceptanceOutput) assert.equal(reservationRequestId, browserReservationRequestId);
  const batchPath = `/production/batches/${batch.id}`;
  const approvePath = `${batchPath}/approve`;
  const snapshot = await scopedRequest(approvePath, 'POST');
  assert.equal(snapshot.status, 200);
  const { rows: [postedSnapshot] } = await db.query(`SELECT id, output_snapshot
    FROM sobatnira.production_calculation_snapshots WHERE id=$1 AND batch_id=$2`, [snapshot.data.id, batch.id]);
  assert.deepEqual(snapshot.data.output_snapshot, postedSnapshot.output_snapshot);
  assert.equal(postedSnapshot.output_snapshot.productionValueRupiah, '500000');
  assert.equal(postedSnapshot.output_snapshot.totalCostRupiah, '125000');
  assert.equal(postedSnapshot.output_snapshot.productionMarginRupiah, '375000');
  assert.equal((await scopedRequest(approvePath, 'POST')).data.id, snapshot.data.id);
  const reservationReplay = await scopedRequest(`/lots/${lotA.id}/juice/reservations`, 'POST', {
    requestId: reservationRequestId, batchId: batch.id, originLotId: lotA.id, quantityMl: '40000',
  });
  assert.equal(reservationReplay.data.state, 'consumed');
  const availability = await scopedRequest(`/lots/${lotA.id}/juice/availability`);
  assert.equal(availability.data.onHandMl, '50000');
  const ownerToken = userTokens['owner@example.invalid'];
  const outsideToken = userTokens['other@example.invalid'];
  assert.equal((await scopedRequest(batchPath, 'GET', undefined, ownerToken)).status, 200);
  assert.equal((await scopedRequest(approvePath, 'POST', undefined, ownerToken)).status, 403);
  const otherRecap = await scopedRequest('/production/recap', 'GET', undefined, outsideToken, outsideFactory);
  assert.equal(otherRecap.status, 200);
  assert.deepEqual(otherRecap.data.items, []);
  assert.equal((await scopedRequest(batchPath, 'GET', undefined, outsideToken)).status, 403);
  assert.equal((await scopedRequest(approvePath, 'POST', undefined, outsideToken)).status, 403);
  const recap = await scopedRequest('/production/recap');
  const profit = await scopedRequest('/production/profit-report', 'GET', undefined, ownerToken);
  assert.equal(recap.status, 200);
  assert.equal(profit.status, 200);
  const lotReport = recap.data.items.find((item) => item.lotId === lotA.id);
  assert.equal(lotReport.snapshotId, snapshot.data.id);
  assert.equal(lotReport.batches[0].id, batch.id);
  assert.equal(lotReport.calculation.finalSugarKg, '25');
  assert.equal(profit.data.items.find((item) => item.lotId === lotA.id).snapshotId, snapshot.data.id);
  if (acceptance) {
    assert.equal(recap.data.totalSugarKg, '25');
    assert.equal(profit.data.totalMarginRupiah, '375000');
    const tool = (operation, args, token = ownerToken) =>
      scopedRequest('/capabilities/query', 'POST', { operation, arguments: args }, token);
    const period = { from: '2026-11-16T00:00:00Z', before: '2026-11-17T00:00:00Z' };
    const report = await tool('get_report_snapshot', period);
    assert.equal(report.status, 200);
    assert.equal(report.data.result.totals.finalSugarKg, '25');
    assert.equal(report.data.result.totals.productionMarginRupiah, '375000');
    assert.equal(report.data.sources.find(row => row.lotId === lotA.id).snapshotId, snapshot.data.id);
    assert.equal((await tool('get_report_snapshot', period, userTokens['admin@example.invalid'])).status, 403);
    assert.equal((await tool('get_report_snapshot', period, outsideToken)).status, 403);
    const lineage = await tool('get_document_lineage', { documentId: updated.document });
    assert.equal(lineage.status, 200);
    assert.deepEqual(lineage.data.result.revisions.map(row => row.revision_id), [updated.revision, initial.revision]);
    assert.ok(lineage.data.result.revisions[0].confirmed_at && lineage.data.result.revisions[0].approved_at);
    const contribution = await tool('get_lot_contribution_summary', { lotId: lotA.id });
    assert.equal(contribution.status, 200);
    assert.equal(contribution.data.result.pageConsumedQuantityMl, '40000');
    console.log('Capability owner, lineage nota, dan kontribusi nira cocok dengan snapshot dan PostgreSQL.');
    if (acceptanceOutput) {
      const ownerPhone = phone(105);
      const ownerMessage = (value, id = randomUUID()) => receive(body(id, value, { SenderE164: ownerPhone }));
      assert.match(await ownerMessage('ASISTEN total produksi 2026-11-16'), /Akses belum tersedia/);
      const grant = await scopedRequest('/owner-agent/sessions', 'POST', { phone: ownerPhone }, ownerToken);
      assert.equal(grant.status, 201);
      assert.match(await ownerMessage(`SAMBUNG ${grant.data.code}`), /tersambung/);
      assert.match(await ownerMessage('ASISTEN total produksi 2026-11-16'), /gula final: 25 kg/);
      assert.match(await ownerMessage(`ASISTEN telusuri batch ${batch.id}`), /40000 mL/);
      const question = 'ASISTEN berapa total produksi dan distribusi grade, serta kontribusi nira terbesar 2026-11-16';
      const withoutBasis = await ownerMessage(question);
      assert.match(withoutBasis, /Untuk peringkat, apakah yang dimaksud/);
      assert.doesNotMatch(withoutBasis, /40000 mL/);
      const insight = await ownerMessage(question + ' berdasarkan tanggal penerimaan kloter batch');
      assert.match(insight, /gula final: 25 kg/);
      assert.match(insight, /Grade A: 25 kg/);
      assert.match(insight, /OCR-A-UJI .*40000 mL/);
      const waId = randomUUID();
      const requested = await ownerMessage('ASISTEN buat laporan 2026-11-16', waId);
      assert.match(requested, /sedang diproses/);
      const reportId = requested.match(/[a-f0-9-]{36}/)[0];
      assert.match(await ownerMessage('ASISTEN buat laporan 2026-11-16', waId), new RegExp(reportId));
      const exportPath = `/report-exports/${reportId}`;
      await waitFor(async () => receipts.some(value => value.text.includes(reportId) && value.text.includes('siap')),
        'Notifikasi ekspor simulasi belum terkirim', 65_000);
      const frozen = await scopedRequest(`${exportPath}/snapshot`, 'GET', undefined, ownerToken);
      assert.equal(frozen.data.status, 'READY');
      assert.deepEqual(frozen.data.snapshot.totals, report.data.result.totals);
      assert.equal((await scopedRequest(exportPath, 'GET', undefined, outsideToken)).status, 403);
      for (const format of ['pdf', 'xlsx']) {
        const artifact = await fetch(`${browserOrigin}/tenants/${tenant}/factories/${factory}${exportPath}/files/${format}`,
          { headers: { Authorization: `Bearer ${ownerToken}` }, signal: AbortSignal.timeout(10_000) });
        assert.equal(artifact.status, 200);
        await writeFile(resolve(acceptanceOutput, `owner-rekap.${format}`), Buffer.from(await artifact.arrayBuffer()));
      }
      const script = resolve(root, 'apps/api/scripts/read-acceptance-pdf.py');
      await requireExit(child(process.env.UV_BIN ?? 'uv',
        ['run', '--locked', '--extra', 'paddle', 'python', script, acceptanceOutput], resolve(root, 'apps/ai')),
      'PDF Rekap gagal diverifikasi.');
      await writeFile(resolve(acceptanceOutput, 'acceptance.json'), JSON.stringify({
        version: 1, browser: browserEvidence,
        intakeKg: [lotA, lotB].map(lot => intake.find(row => row.lot_id === lot.id).weight),
        milledCaneKg: milling.map(row => row.cane),
        producedJuiceLiters: milling.map(row => row.juice),
        batch: { code, consumedMl: contribution.data.result.pageConsumedQuantityMl,
          remainingMl: availability.data.onHandMl, source: 'approved-ledger' },
        report: report.data.result.totals,
        grades: report.data.result.grades,
        lineageVersionCount: lineage.data.result.revisions.length,
        checks: ['adapter-ocr', 'deduplication', 'replay', 'owner-admin-factory',
          'report-snapshot', 'flutter-pdf', 'owner-agent', 'production-insight', 'pdf', 'xlsx', 'report-notice'],
      }, null, 2) + '\n');
      console.log(`Bukti acceptance disimpan di ${acceptanceOutput}.`);
    }
  }
  console.log('Smoke Flutter dan PostgreSQL lulus. Batch, stok, pengiriman ulang, snapshot laporan, dan akses tiga akun cocok.');
}

// The real form end to end: three receipts, then one sheet photographed at 22.00 and again at 23.00.
async function pageSmoke() {
  const ai = resolve(root, 'apps/ai');
  const render = 'import sys,random;from pathlib import Path;from render_notes import PAGES,photo,production_page,truck;d=Path(sys.argv[1]);' +
    "s=[x['sticker'] for x in PAGES['page_2300']['sections']];" +
    "[truck({**x,'name':f'receipt-{i}','vehicle':'S 1234 AB'}).save(d/f'receipt-{i}.jpg',quality=90) for i,x in enumerate(s)];" +
    '[photo(production_page(p),random.Random(n)).save(d/f"{n}.jpg",quality=90) for n,p in PAGES.items()]';
  await requireExit(child(process.env.UV_BIN ?? 'uv', ['run','--locked','--extra','paddle','python','-c',render,staging], ai), 'Pembuatan fixture gagal');
  const suppliers = {};
  for (const name of ['Kebun Makmur', 'Kebun Rejo']) {
    suppliers[name] = randomUUID();
    await db.query('INSERT INTO sobatnira.suppliers (id,tenant_id,name) VALUES ($1,$2,$3)', [suppliers[name], tenant, name]);
  }
  const client = createBridge({ apiUrl: url(ports.api), token: process.env.WHATSAPP_ADAPTER_INTERNAL_TOKEN, mediaDir: staging });
  const read = async (file) => {
    const event = body(randomUUID(), '', { media: [{ path: resolve(staging, file), contentType: 'image/jpeg' }] });
    const started = Date.now();
    assert.match(await receive(event), /Foto diterima/);
    const status = await waitFor(async () => {
      // A repeated page moves to the sheet it continues, so the target is looked up again on every poll.
      const { rows: [target] } = await db.query(`SELECT r.document_id,r.id FROM whatsapp_inbound_messages m
        JOIN document_revisions r ON r.id=(m.outcome->>'revision_id')::uuid WHERE m.provider_message_id=$1`, [event.MessageSid]);
      const value = await client.status(phone(101), target.document_id, target.id);
      return ['EXTRACTED','NEEDS_CLARIFICATION','MANUAL_REVIEW_REQUIRED','FAILED_FINAL'].includes(value.processing_status) &&
        { ...value, target };
    }, `OCR belum menyelesaikan ${file}`, 750_000);
    console.log(`${file}: ${status.processing_status}, ${Math.round((Date.now() - started) / 1000)} detik`);
    assert.equal(status.can_confirm, true, JSON.stringify({ question: status.pending_question, issues: status.issues }));
    const notice = await waitFor(async () => {
      const { rows: [sent] } = await db.query("SELECT provider_message_id FROM whatsapp_notices WHERE revision_id=$1 AND status='SENT'", [status.target.id]);
      return sent && receipts.find(({ id }) => id === sent.provider_message_id);
    }, 'Ringkasan WhatsApp belum dikirim');
    console.log(notice.text);
    return { ...status, reply: await receive(body(randomUUID(), 'KIRIM', { ReplyToId: notice.id })) };
  };
  const approve = async ({ target }, values) => {
    const { rows: [task] } = await db.query(`SELECT r.id,r.version FROM admin_review_tasks t JOIN document_revisions r ON r.id=t.revision_id
      WHERE r.document_id=$1 ORDER BY r.version DESC LIMIT 1`, [target.document_id]);
    const response = await fetch(`${url(ports.api)}/api/v1/mobile/documents/${target.document_id}/validate`, { method: 'POST',
      headers: { Authorization: `Bearer ${userTokens['admin@example.invalid']}`, 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
      body: JSON.stringify({ revision_id: task.id, expected_version: task.version, decision: 'VALIDATED', ...values }) });
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  };
  const lots = {};
  for (const index of [0, 1, 2]) {
    const note = await read(`receipt-${index}.jpg`);
    assert.match(note.reply, /Tebu masuk tercatat/);
    const { kloter } = await client.status(phone(101), note.target.document_id, note.target.id);
    const supplierId = suppliers[note.extraction.header.supplier_name.normalized_value];
    lots[kloter.code] = { id: randomUUID(), milled: new Date(Date.parse(kloter.arrived_at) + 60_000).toISOString() };
    await db.query(`INSERT INTO sobatnira.lots (id,tenant_id,factory_id,supplier_id,received_at,display_code) VALUES ($1,$2,$3,$4,$5,$6)`,
      [lots[kloter.code].id, tenant, factory, supplierId, kloter.arrived_at, kloter.code]);
    await approve(note, { lot_id: lots[kloter.code].id, supplier_id: supplierId });
  }
  const codes = ['MKM-260926-1A', 'REJ-260926-1A', 'MKM-250926-1A'];
  assert.deepEqual(Object.keys(lots), codes);
  const milling = (...labels) => ({ milling: labels.map(label => ({ cane_label: label, lot_id: lots[label].id,
    occurred_at: lots[label].milled, juice_produced_liters: '100' })) });
  const content = (note) => note.extraction.cane_blocks.map(block => [block.cane_label.normalized_value,
    block.batches.map(row => row.output.hasil_kg.normalized_value)]);
  const first = await read('page_2200.jpg');
  assert.deepEqual(content(first), [[codes[0], [284, 276, 247, 243]]]);
  await approve(first, milling(codes[0]));
  const later = await read('page_2300.jpg');
  assert.equal(later.target.document_id, first.target.document_id);
  assert.deepEqual(content(later), [[codes[0], [284, 276, 247, 243]], [codes[1], [231, 219]], [codes[2], [268]]]);
  await approve(later, milling(codes[1], codes[2]));
  const { rows: booked } = await db.query(`SELECT l.display_code AS code,count(*)::int AS times FROM sobatnira.milling_records m
    JOIN sobatnira.lots l ON l.id=m.lot_id WHERE m.ocr_document_id=$1 GROUP BY 1`, [first.target.document_id]);
  assert.deepEqual(Object.fromEntries(booked.map(row => [row.code, row.times])), Object.fromEntries(codes.map(code => [code, 1])));
  console.log('Smoke halaman lulus: tiga kloter, satu halaman, dua penggilingan baru pada pengesahan kedua.');
}

async function stop() {
  if (stopping) return;
  stopping = true;
  webServer?.closeAllConnections();
  await new Promise((resolve) => webServer ? webServer.close(resolve) : resolve());
  await service?.stop();
  await Promise.all(children.filter((p) => p.pid && p.exitCode === null).map((p) => {
    if (process.platform === 'win32') {
      return new Promise((resolve) => execFile('taskkill.exe', ['/pid', String(p.pid), '/t', '/f'],
        { windowsHide: true }, resolve));
    }
    p.kill();
  }));
  authServer?.closeAllConnections();
  await new Promise((resolve) => authServer ? authServer.close(resolve) : resolve());
  await db.onModuleDestroy();
}

for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => { void stop().then(() => process.exit(0)); });
try {
  if (acceptanceOutput) {
    await mkdir(dirname(acceptanceOutput), { recursive: true });
    await mkdir(acceptanceOutput);
  }
  await boot();
  if (pageOnly) await pageSmoke();
  else if (runSmoke) await smoke(ocrOnly);
  if (pageOnly || ocrOnly || acceptanceBrowser) await stop();
}
catch (error) { console.error(error.message); await stop(); process.exitCode = 1; }
