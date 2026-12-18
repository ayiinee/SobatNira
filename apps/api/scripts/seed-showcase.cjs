// Import the November presentation fixtures into the dedicated factory.
// Run from apps/api after npm run build; default mode rolls back all database writes.
// Usage: node --env-file=<deployment-env> scripts/seed-showcase.cjs [--apply]
const { createHash } = require('node:crypto');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseArgs } = require('node:util');
const { Client } = require('pg');
const { createApplication } = require('../dist/application');
const { loadMigrationConfiguration } = require('../dist/config/backend.config');
const { postgresClientOptions } = require('../dist/database/postgres.config');
const { DatabaseService } = require('../dist/database/database.service');
const { Database } = require('../dist/documents/database');
const { Review } = require('../dist/documents/review');
const { MediaStorage, imageMime } = require('../dist/documents/media');
const { Batches } = require('../dist/production/batches');
const { JuiceRepository } = require('../dist/juice/juice.repository');
const { LotClosureService } = require('../dist/juice/lot-closure.service');
const { useTransactionFixture } = require('../test/integration/database-fixture.cjs');

const namespace = 'sobatnira-mojoagung-nov-2026-v1';
const tenantName = 'CV Tebu Manis Sejahtera';
const factoryName = 'Pabrik Gula Merah Mojoagung';
const source = 'PRESENTATION_FIXTURE';
const seedPhone = '+12025550173'; // Reserved fictional number; never activated for intake.
const roles = ['owner', 'admin'];
const project = 'vimmrnccaiweovnydybq';
const repo = resolve(__dirname, '../../..');
const hash = value => createHash('sha256').update(value).digest('hex');
function id(label) {
  const value = hash(namespace + ':' + label);
  return value.slice(0,8) + '-' + value.slice(8,12) + '-4' + value.slice(13,16) +
    '-a' + value.slice(17,20) + '-' + value.slice(20,32);
}
const tenant = id('tenant');
const factory = id('factory');
const sum = (items, value) => items.reduce((total, item) => total + value(item), 0);
const at = (lot, time) => lot.date + 'T' + time + ':00+07:00';

function dataset() {
  const kloter = resolve(repo, 'apps/mobile/lib/features/kloter');
  const fixtures = readFileSync(join(kloter, 'demo_lot_fixture.dart'), 'utf8');
  const statuses = new Map([...readFileSync(join(kloter, 'demo_production.dart'), 'utf8')
    .matchAll(/DemoKloter\(\s*'(MJT-\d{6}-\w+)',\s*\d+,\s*KloterStatus\.(done|review)/g)]
    .map(([, code, status]) => [code, status]));
  const lots = [...fixtures.matchAll(/DemoLotFixture\('(MJT-\d{6}-(\w+))',\s*(\d+),\s*'([^']+)',\s*(\d+),\s*(\d+),\s*(-?\d+),\s*(\d+)\)/g)]
    .map(([, original, suffix, dayText, name, caneText, sugarText, marginText, countText]) => {
      const [day, caneKg, sugar, margin, count] = [dayText, caneText, sugarText, marginText, countText].map(Number);
      const date = '2026-11-' + String(1 + Math.round((day - 10) * 29 / 10)).padStart(2, '0');
      const code = 'MJT-' + date.slice(-2) + '1126-' + suffix;
      const closed = statuses.get(original) !== 'review';
      const brix = (165 + caneKg % 37) / 10;
      let remaining = sugar;
      const batches = Array.from({ length: count }, (_, i) => {
        const number = i + 1;
        const weight = number === count ? remaining : Math.floor(sugar / count) + i % 3 - 1;
        remaining -= weight;
        const grade = ['A','B','C'][i % 3];
        const price = [20000,18000,15000][i % 3];
        return { number, weight, grade, price, wok: i % 3 + 1,
          time: String(8 + number + day % 4).padStart(2, '0') + ':' + (number % 2 ? '40' : '15'),
          liters: 80 + (caneKg + number * 7) % 36,
          contentsKg: 85 + (caneKg + number * 11) % 27,
          lime: ['1/2 wadah', '1 wadah', '1 1/2 wadah'][number % 3],
          approved: closed || number < count };
      });
      return { code, date, caneKg, brix, batches, closed, margin, sugar,
        supplier: name === 'Pemasok Contoh G' ? 'Sudarno' : name,
        vehicle: 'S ' + String(1800 + caneKg % 7000) + ' W' + String.fromCharCode(65 + day % 26),
        caneType: ['BL','PS862','PS864'][day % 3] };
    });
  if (lots.length !== 17 || new Set(lots.map(lot => lot.code)).size !== 17 || lots.some(lot =>
    sum(lot.batches, batch => batch.weight) !== lot.sugar || sum(lot.batches, batch => batch.weight * batch.price) < lot.margin))
    throw new Error('Fixture kloter Flutter berubah atau tidak konsisten.');
  return lots;
}

function noteSpecs(lot) {
  // Chef and shift vary so the owner insight workspace has real groups to compare.
  const shift = lot.date.endsWith('0') || lot.date.endsWith('5') ? 'Siang' : 'Pagi';
  const chef = ['Indra', 'Yudi', 'Eko'][[...lot.code].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 3];
  const rows = lot.batches.map(batch => ({
    wok: batch.wok, brix: String(lot.brix), isi: batch.contentsKg, lime: batch.lime.replace(' wadah', ''),
    time: batch.time, grade: batch.grade, hasil: batch.weight,
  }));
  const day = lot.date.split('-').reverse().join('-');
  return [{
    name: lot.code + '-kedatangan', type: 'truck', date: day, supplier: lot.supplier,
    vehicle: lot.vehicle, brix: lot.brix, weight: lot.caneKg, cane_type: lot.caneType,
  }, {
    // A printed section holds five rows; a longer kloter continues in the next one under the same sticker.
    name: lot.code + '-produksi', type: 'production_page', shift, chef,
    sections: Array.from({ length: Math.ceil(rows.length / 5) }, (_, index) => ({
      date: day.slice(0, 5).replace('-', '/'), shift, chef, rows: rows.slice(index * 5, index * 5 + 5),
      sticker: { date: day, supplier: lot.supplier, brix: lot.brix, cane_type: lot.caneType, weight: lot.caneKg },
    })),
  }];
}

function render(lots, folder) {
  const ai = join(repo, 'apps/ai');
  const python = process.env.SHOWCASE_PYTHON || (process.platform === 'win32'
    ? join(ai, '.venv/Scripts/python.exe') : join(ai, '.venv/bin/python'));
  const result = spawnSync(python, [join(ai, 'render_notes.py'), folder],
    { input: JSON.stringify(lots.flatMap(noteSpecs)), encoding: 'utf8' });
  if (result.error || result.status !== 0) throw new Error('Pembuatan nota JPEG gagal: ' + (result.error?.code || result.stderr.trim()));
}

async function provision(client) {
  const users = {};
  const target = await client.query('SELECT id, name FROM sobatnira.tenants WHERE lower(name)=lower($1) OR id=$2', [tenantName,tenant]);
  if (target.rows.some(row => row.id !== tenant || row.name !== tenantName)) throw new Error('Nama tenant sudah digunakan.');
  await client.query('INSERT INTO sobatnira.tenants(id,name) VALUES($1,$2) ON CONFLICT (id) DO NOTHING', [tenant, tenantName]);
  await client.query('INSERT INTO sobatnira.factories(id,tenant_id,name) VALUES($1,$2,$3) ON CONFLICT (id) DO NOTHING', [factory, tenant, factoryName]);
  const scope = await client.query('SELECT 1 FROM sobatnira.factories f JOIN sobatnira.tenants t ON t.id=f.tenant_id WHERE f.id=$1 AND f.tenant_id=$2 AND f.name=$3 AND f.is_active AND t.is_active', [factory, tenant, factoryName]);
  if (scope.rowCount !== 1) throw new Error('Pabrik final atau tenant tidak aktif atau tidak sesuai.');
  for (const role of roles) {
    const result = await client.query('SELECT id FROM auth.users WHERE lower(email)=$1 AND email_confirmed_at IS NOT NULL',
      [role + '.mojoagung@sobatnira.test']);
    if (result.rowCount !== 1) throw new Error('Akun Supabase ' + role + ' belum siap.');
    users[role] = result.rows[0].id;
    const user = users[role];
    await client.query('INSERT INTO sobatnira.tenant_memberships(tenant_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [tenant,user]);
    await client.query('INSERT INTO sobatnira.factory_memberships(tenant_id,factory_id,user_id,role) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [tenant,factory,user,role]);
    await client.query('INSERT INTO review_memberships(user_id,factory_id,role) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [user,factory,role.toUpperCase()]);
    const membership = await client.query('SELECT 1 FROM sobatnira.tenant_memberships t JOIN sobatnira.factory_memberships f USING(tenant_id,user_id) JOIN review_memberships r USING(factory_id,user_id) WHERE t.tenant_id=$1 AND f.factory_id=$2 AND t.user_id=$3 AND f.role=$4 AND r.role=$5 AND t.is_active AND f.is_active AND r.active',
      [tenant,factory,user,role,role.toUpperCase()]);
    if (membership.rowCount !== 1) throw new Error('Keanggotaan ' + role + ' tidak sesuai.');
  }
  await client.query('INSERT INTO operator_contacts(id,factory_id,display_name,phone_e164,active) VALUES($1,$2,$3,$4,false) ON CONFLICT (id) DO NOTHING',
    [id('source-operator'),factory,'Operator Pabrik',seedPhone]);
  return users;
}

async function reviewNote(client, review, user, lot, spec, values, approval, folder, media) {
  const bytes = readFileSync(join(folder, spec.name + '.jpg'));
  const mime = imageMime(bytes, 'image/jpeg');
  const digest = hash(bytes);
  const [message, asset, document, submission, revision] = ['message','asset','document','submission','revision'].map(key => id(spec.name + ':' + key));
  const type = spec.type === 'truck' ? 'TRUCK_ARRIVAL_NOTE' : 'PRODUCTION_NOTE';
  const objectKey = hash(namespace + ':' + factory + ':' + spec.name + ':' + digest);
  const received = at(lot, spec.type === 'truck' ? '06:00' : '18:00');
  await client.query('INSERT INTO whatsapp_inbound_messages(id,operator_id,provider_message_id,event,fingerprint,received_at) VALUES($1,$2,$3,$4,$5,$6)',
    [message,id('source-operator'),namespace + ':' + spec.name,{ source, dataset: namespace, message_type: 'IMAGE' },digest,received]);
  await client.query('INSERT INTO media_assets(id,factory_id,object_key,mime_type,size_bytes,sha256,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [asset,factory,objectKey,mime,bytes.length,digest,received]);
  await client.query('INSERT INTO source_documents(id,factory_id,document_type,created_at) VALUES($1,$2,$3,$4)', [document,factory,type,received]);
  await client.query('INSERT INTO document_submissions(id,document_id,inbound_message_id,media_asset_id,created_at) VALUES($1,$2,$3,$4,$5)',
    [submission,document,message,asset,received]);
  await client.query("INSERT INTO document_revisions(id,document_id,submission_id,version,processing_status,created_at) VALUES($1,$2,$3,1,'MANUAL_REVIEW_REQUIRED',$4)",
    [revision,document,submission,received]);
  await client.query('UPDATE source_documents SET current_revision_id=$2 WHERE id=$1', [document,revision]);
  await client.query("INSERT INTO admin_review_tasks(id,document_id,revision_id,status,created_at) VALUES($1,$2,$3,'MANUAL_REVIEW_REQUIRED',$4)",
    [id(spec.name + ':task'),document,revision,received]);
  await client.query('INSERT INTO audit_events(document_id,revision_id,action,details,created_at) VALUES($1,$2,$3,$4,$5)',
    [document,revision,'PRESENTATION_FIXTURE_IMPORTED',{ source, dataset: namespace, source_sha256: digest },received]);
  const draft = await review.change(user,document,'MANUAL_ENTRY',id(spec.name + ':draft'),{
    revision_id: revision, expected_version: 1, document_type: type, values,
    note: 'Transkripsi arsip nota November 2026.', ...(spec.sections ? { rows_per_block: [sum(spec.sections, section => section.rows.length)] } : {}),
  });
  const approved = await review.change(user,document,'VALIDATE',id(spec.name + ':approval'),{
    revision_id: draft.revision_id, expected_version: draft.version, decision: 'VALIDATED', ...approval,
  });
  media.push({ objectKey, mime, bytes, digest });
  return { documentId: document, revisionId: approved.revision_id };
}

async function importLot(client, services, access, lot, folder, media) {
  const lotId = id('lot:' + lot.code);
  const supplier = id('supplier:' + lot.supplier);
  const existing = await client.query('SELECT id FROM sobatnira.lots WHERE tenant_id=$1 AND factory_id=$2 AND display_code=$3', [tenant,factory,lot.code]);
  if (existing.rowCount) {
    const approvals = await client.query('SELECT count(*)::int AS n FROM document_approvals WHERE document_id=ANY($1::uuid[])',
      [noteSpecs(lot).map(spec => id(spec.name + ':document'))]);
    if (existing.rows[0].id !== lotId || approvals.rows[0].n !== 2) throw new Error('Kloter sudah ada dengan sumber berbeda.');
    return false;
  }
  await client.query('INSERT INTO sobatnira.suppliers(id,tenant_id,name) VALUES($1,$2,$3) ON CONFLICT (id) DO NOTHING', [supplier,tenant,lot.supplier]);
  await client.query('INSERT INTO sobatnira.lots(id,tenant_id,factory_id,supplier_id,display_code,received_at) VALUES($1,$2,$3,$4,$5,$6)',
    [lotId,tenant,factory,supplier,lot.code,at(lot,'06:00')]);
  const [truck, production] = noteSpecs(lot);
  await reviewNote(client,services.review,access.userId,lot,truck,{
    'header.arrival_date': lot.date, 'header.supplier_name': lot.supplier, 'header.vehicle_number': truck.vehicle,
    'header.brix': lot.brix, 'header.net_weight_kg': lot.caneKg, 'header.cane_type': lot.caneType,
  },{ lot_id: lotId, supplier_id: supplier },folder,media);
  const values = { 'header.production_date': lot.date, 'header.shift': production.shift,
    'header.chef': production.chef, 'cane_blocks.0.cane_label': lot.supplier };
  for (const [index, batch] of lot.batches.entries()) {
    const base = 'cane_blocks.0.batches.' + index + '.';
    Object.assign(values,{
      [base + 'pan_number']: String(batch.wok), [base + 'brix']: lot.brix, [base + 'cooking.isi_kg']: batch.contentsKg,
      [base + 'cooking.gamping']: batch.lime, [base + 'cooking.jam_turun']: batch.time,
      [base + 'output.grade']: batch.grade, [base + 'output.hasil_kg']: batch.weight,
    });
  }
  const note = await reviewNote(client,services.review,access.userId,lot,production,values,{ milling: [{
    cane_label: lot.supplier, lot_id: lotId, occurred_at: at(lot,'07:00'),
    juice_produced_liters: String(sum(lot.batches, batch => batch.liters)),
  }] },folder,media);
  const costs = sum(lot.batches, batch => batch.weight * batch.price) - lot.margin;
  const operational = Math.floor(costs * 0.16);
  const ingredient = Math.floor(costs * 0.05);
  const other = Math.floor(costs * 0.03);
  await services.batches.costs(access,lotId,{ caneCostRupiah: String(costs - operational - ingredient - other),
    operationalCostRupiah: String(operational), ingredientCostRupiah: String(ingredient), otherCostRupiah: String(other) });
  for (const batch of lot.batches) {
    const batchId = id(lot.code + ':batch:' + batch.number);
    const quantityMl = String(batch.liters * 1000);
    await services.batches.create(access,{
      id: batchId, lotId, code: lot.code + '-B' + batch.number, wokNumber: batch.wok,
      occurredAt: at(lot,batch.time), quantityMl, physicalWeightKg: String(batch.weight),
      grades: [{ code: batch.grade, weightKg: String(batch.weight), pricePerKgRupiah: String(batch.price) }],
      source: { ...note, block: lot.supplier, rowReference: 'ROW-' + batch.number },
    });
    await services.juice.reserve(access,lotId,{ requestId: id(batchId + ':reserve'), batchId, originLotId: lotId, quantityMl, synthetic: false });
    if (batch.approved) await services.batches.approve(access,batchId);
  }
  if (lot.closed) await services.closure.close(access,lotId,false,'');
  return true;
}

async function verify(client, lots) {
  const ids = lots.map(lot => id('lot:' + lot.code));
  const result = await client.query("SELECT (SELECT count(*)::int FROM sobatnira.intake_records WHERE lot_id=ANY($1::uuid[]) AND ocr_revision_id IS NOT NULL) AS intake, (SELECT count(*)::int FROM sobatnira.milling_records WHERE lot_id=ANY($1::uuid[]) AND ocr_revision_id IS NOT NULL) AS milling, (SELECT coalesce(sum(net_weight_kg),0)::float8 FROM sobatnira.intake_records WHERE lot_id=ANY($1::uuid[])) AS cane, count(*)::int AS batches, count(*) FILTER(WHERE status='approved')::int AS approved, coalesce(sum(physical_weight_kg) FILTER(WHERE status='approved'),0)::float8 AS sugar FROM sobatnira.production_batches WHERE lot_id=ANY($1::uuid[]) AND source_revision_id IS NOT NULL", [ids]);
  const data = result.rows[0];
  const batches = lots.flatMap(lot => lot.batches);
  const expected = { intake: lots.length, milling: lots.length, cane: sum(lots, lot => lot.caneKg),
    batches: batches.length, approved: batches.filter(batch => batch.approved).length,
    sugar: sum(batches.filter(batch => batch.approved), batch => batch.weight) };
  if (Object.keys(expected).some(key => data[key] !== expected[key])) throw new Error('Hasil pembukuan tidak cocok dengan fixture: ' + JSON.stringify({ data,expected }));
  return data;
}

async function main() {
  const { values } = parseArgs({ options: { apply: { type: 'boolean' }, 'check-one': { type: 'boolean' } } });
  if (values.apply && values['check-one']) throw new Error('Gunakan --check-one hanya untuk dry run.');
  const config = loadMigrationConfiguration({ envFile: false });
  const url = new URL(config.postgres.url);
  if (new URL(config.supabase.url).hostname !== project + '.supabase.co' ||
      !(url.hostname === 'db.' + project + '.supabase.co' || decodeURIComponent(url.username).endsWith('.' + project)))
    throw new Error('Target bukan database Supabase SobatNira.');
  const client = new Client(postgresClientOptions(config));
  const folder = mkdtempSync(join(tmpdir(),'sobatnira-mojoagung-'));
  let app;
  let context = 'setup';
  try {
    const lots = values['check-one'] ? dataset().slice(0,1) : dataset();
    render(lots,folder);
    await client.connect();
    app = await createApplication({ envFile: false });
    const storage = app.get(MediaStorage);
    if (values.apply) await storage.check();
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[namespace]);
    const users = await provision(client);
    for (const database of [app.get(DatabaseService),app.get(Database)]) useTransactionFixture(database,client);
    const services = { review: app.get(Review), batches: app.get(Batches),
      juice: app.get(JuiceRepository), closure: app.get(LotClosureService) };
    const access = { tenantId: tenant, factoryId: factory, factoryName, userId: users.admin, role: 'admin' };
    const media = [];
    let added = 0;
    for (const lot of lots) {
      context = lot.code;
      if (await importLot(client,services,access,lot,folder,media)) added++;
      console.log(context + ' checked');
    }
    context = 'reconciliation';
    const result = await verify(client,lots);
    if (values.apply) {
      context = 'private media';
      for (let i = 0; i < media.length; i += 4) {
        await Promise.all(media.slice(i,i+4).map(async asset => {
          await storage.put(asset.objectKey,asset.mime,asset.bytes);
          await storage.verifiedRead(asset.objectKey,{ mime_type: asset.mime, size_bytes: asset.bytes.length, sha256: asset.digest });
        }));
      }
    }
    await client.query(values.apply ? 'COMMIT' : 'ROLLBACK');
    console.log(JSON.stringify({ saved: !!values.apply, tenant, factory, added, ...result }));
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw new Error(context + ': ' + (error.code || error.name) + ' ' + error.message.replace(/postgres(?:ql)?:\/\/[^ ]+/g,'[connection]'));
  } finally {
    await app?.close();
    await client.end();
    rmSync(folder, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
