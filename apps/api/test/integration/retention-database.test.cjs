const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFile, readdir } = require('node:fs/promises');
const { resolve } = require('node:path');
const { intakeFixture } = require('./intake-fixture.cjs');
const { MediaStorage } = require('../../dist/documents/media');
const { ReportRetention } = require('../../dist/storage/report-retention');
const { OrphanRetention } = require('../../dist/storage/orphan-retention');

test('export history paginates without leaking another requester or factory', async t => {
  const previous = process.env.REPORT_EXPORT_ENABLED;
  process.env.REPORT_EXPORT_ENABLED = 'true';
  t.after(() => {
    if (previous === undefined) delete process.env.REPORT_EXPORT_ENABLED;
    else process.env.REPORT_EXPORT_ENABLED = previous;
  });
  const f = await intakeFixture();
  t.after(() => f.close());
  await f.client.query(`INSERT INTO sobatnira.report_exports
    (tenant_id,factory_id,requested_by,idempotency_key,input_hash,snapshot,status,artifacts,finished_at,created_at)
    SELECT $1,$2,$3,gen_random_uuid(),'fixture','{}','READY','{}',
      clock_timestamp()-interval '28 days', '2026-01-01'::timestamptz
    FROM generate_series(1,23)`, [f.ids.tenant,f.ids.factory,f.ids.owner]);
  const other = randomUUID();
  await f.client.query(`INSERT INTO sobatnira.report_exports
    (id,tenant_id,factory_id,requested_by,idempotency_key,input_hash,snapshot)
    VALUES ($1,$2,$3,$4,$5,'fixture','{}')`,
  [other,f.ids.tenant,f.ids.factory,f.ids.admin,randomUUID()]);
  const path = f.root+'/report-exports';
  const read = query => f.request(path+query,'GET',undefined,'fixture-owner');
  const first = await read('');
  assert.equal(first.status,200);
  assert.equal(first.body.items.length,20);
  assert.ok(first.body.items.every(item => item.status==='READY' && item.daysRemaining>=1 && item.daysRemaining<=3));
  const second = await read('?beforeId='+first.body.nextBeforeId);
  assert.equal(second.body.items.length,3);
  assert.equal(second.body.nextBeforeId,null);
  assert.equal(new Set([...first.body.items,...second.body.items].map(item=>item.id)).size,23);
  assert.ok(!first.body.items.some(item=>item.id===other));
  assert.deepEqual((await read('?beforeId='+other)).body.items,[]);
  assert.equal((await read('?beforeId=invalid')).status,400);
});

test('expiry reminders persist each owner stage and isolate report access', async t => {
  const previous = process.env.REPORT_EXPORT_ENABLED;
  process.env.REPORT_EXPORT_ENABLED = 'true';
  t.after(() => {
    if (previous === undefined) delete process.env.REPORT_EXPORT_ENABLED;
    else process.env.REPORT_EXPORT_ENABLED = previous;
  });
  const f = await intakeFixture();
  t.after(() => f.close());
  const id = randomUUID();
  await f.client.query(`INSERT INTO sobatnira.report_exports
    (id,tenant_id,factory_id,requested_by,idempotency_key,input_hash,snapshot,status,artifacts,finished_at)
    VALUES ($1,$2,$3,$4,$5,'fixture','{}','READY','{}',clock_timestamp()-interval '25 days')`,
  [id,f.ids.tenant,f.ids.factory,f.ids.owner,randomUUID()]);
  const path = f.root + '/report-exports/expiry-reminders';
  const read = () => f.request(path,'GET',undefined,'fixture-owner');
  const initial = await read();
  assert.equal(initial.status,200);
  assert.equal(initial.body.items.length,1);
  assert.equal(initial.body.items[0].stage,7);
  assert.equal(initial.body.items[0].unseen,true);
  assert.equal((await f.request(path)).status,403);
  const seen = items => f.request(path+'/seen','POST',{items},'fixture-owner');
  assert.equal((await seen([{id,stage:7}])).status,200);
  assert.equal((await read()).body.items[0].unseen,false);
  await f.client.query("UPDATE sobatnira.report_exports SET finished_at=clock_timestamp()-interval '28 days' WHERE id=$1",[id]);
  assert.equal((await read()).body.items[0].stage,3);
  assert.equal((await read()).body.items[0].unseen,true);
  // A stale acknowledgment must not suppress the next reminder.
  await seen([{id,stage:7}]);
  assert.equal((await read()).body.items[0].unseen,true);
  await seen([{id,stage:3}]);
  await f.client.query("UPDATE sobatnira.report_exports SET finished_at=clock_timestamp()-interval '29 days 12 hours' WHERE id=$1",[id]);
  assert.equal((await read()).body.items[0].stage,1);
  await f.client.query("UPDATE sobatnira.report_exports SET finished_at=clock_timestamp()-interval '31 days' WHERE id=$1",[id]);
  assert.deepEqual((await read()).body.items,[]);
});

test('report expiration and purge honor scope, holds and active delivery', async t => {
  const previous = process.env.REPORT_EXPORT_ENABLED;
  process.env.REPORT_EXPORT_ENABLED = 'true';
  t.after(() => {
    if (previous === undefined) delete process.env.REPORT_EXPORT_ENABLED;
    else process.env.REPORT_EXPORT_ENABLED = previous;
  });
  const f = await intakeFixture();
  t.after(() => f.close());
  const { tenant, factory, owner } = f.ids;
  const expired = randomUUID(), legacy = randomUUID(), heldByDelivery = randomUUID();
  for (const id of [expired, legacy, heldByDelivery]) {
    await f.client.query(`INSERT INTO sobatnira.report_exports
      (id,tenant_id,factory_id,requested_by,idempotency_key,input_hash,snapshot,status,artifacts,
        finished_at,retention_started_at)
      VALUES ($1,$2,$3,$4,$5,'fixture','{"from":"2026-01-01","private":"fixture"}','READY','{}',
        clock_timestamp()-interval '31 days',CASE WHEN $6 THEN NULL ELSE clock_timestamp()-interval '32 days' END)`,
    [id, tenant, factory, owner, randomUUID(), id === legacy]);
  }
  await f.client.query(`INSERT INTO sobatnira.report_export_notices(report_id,status,claim_token,lease_until)
    VALUES ($1,'PROCESSING',$2,clock_timestamp()+interval '1 hour')`, [heldByDelivery, randomUUID()]);
  const download = id => f.request(f.root + '/report-exports/' + id + '/files/pdf', 'GET', undefined, 'fixture-owner');
  assert.equal((await download(expired)).status, 410);
  assert.equal((await download(legacy)).status, 409);
  const status = await f.request(f.root + '/report-exports/' + expired, 'GET', undefined, 'fixture-owner');
  assert.equal(status.body.status, 'EXPIRED');
  assert.equal(status.body.formats, undefined);
  assert.ok(status.body.expiresAt);
  assert.equal((await f.request(f.otherRoot + '/retention', 'GET', undefined, 'fixture-owner')).status, 403);
  assert.equal((await f.request(f.root + '/retention')).status, 403);

  const holdsPath = f.root + '/retention/holds';
  assert.equal((await f.request(holdsPath, 'POST', { scope: 'tenant', caseReference: 'Synthetic' }, 'fixture-owner')).status, 404);
  const { status: held, body: hold } = await f.request(holdsPath, 'POST', { caseReference: 'Synthetic' }, 'fixture-owner');
  assert.equal(held, 201);
  const cleanup = f.app.get(ReportRetention);
  const remove = t.mock.method(f.app.get(MediaStorage), 'removeReport', async () => {});
  assert.equal(await cleanup.purgeOne(tenant), false);
  assert.equal(remove.mock.callCount(), 0);
  assert.equal((await f.request(holdsPath + '/' + hold.id + '/release', 'POST', {}, 'fixture-owner')).status, 201);
  assert.equal(await cleanup.purgeOne(tenant), true);
  assert.equal(remove.mock.callCount(), 2);
  assert.equal(await cleanup.purgeOne(tenant), false);
  const { rows: [row] } = await f.client.query('SELECT snapshot,content_purged_at FROM sobatnira.report_exports WHERE id=$1', [expired]);
  assert.deepEqual(row.snapshot, { from: '2026-01-01' });
  assert.ok(row.content_purged_at);
  const { rows: [event] } = await f.client.query(
    'SELECT category,policy_version FROM sobatnira.retention_purge_events WHERE resource_id=$1', [expired]);
  assert.deepEqual(event, { category: 'report', policy_version: 'id-v1' });
});

test('orphan worker waits for a second observation and protects reused or attached originals', async t => {
  const f = await intakeFixture();
  t.after(() => f.close());
  const { rows: [schema] } = await f.client.query("SELECT to_regclass('public.media_uploads') AS manifest");
  if (!schema.manifest) {
    const directory = resolve(__dirname, '../../migrations/ocr');
    for (const file of (await readdir(directory)).filter(name => /^\d+.*\.sql$/.test(name)).sort()) {
      await f.client.query(await readFile(resolve(directory, file), 'utf8'));
    }
  }
  const { tenant, factory } = f.ids;
  const key = 'a'.repeat(64);
  await f.client.query(`INSERT INTO public.media_uploads(object_key,factory_id,mime_type,size_bytes,sha256,last_attempt_at)
    VALUES ($1,$2,'image/png',12,$1,clock_timestamp()-interval '8 days')`, [key, factory]);
  const media = f.app.get(MediaStorage);
  let identity = { modified: new Date(Date.now() - 10 * 86_400_000), etag: '"synthetic-first"' };
  t.mock.method(media, 'originalIdentity', async () => identity);
  const remove = t.mock.method(media, 'removeOldOriginal', async () => true);
  const worker = f.app.get(OrphanRetention);
  assert.equal(await worker.processOne(tenant), 'marked');
  assert.equal(await worker.processOne(tenant), undefined);
  const age = () => f.client.query(`UPDATE sobatnira.retention_orphan_marks SET marked_at=clock_timestamp()-interval '49 hours'
    WHERE object_key=$1`, [key]);
  await age();
  identity = { ...identity, etag: '"synthetic-replaced"' };
  assert.equal(await worker.processOne(tenant), 'marked');
  assert.equal(remove.mock.callCount(), 0);
  await age();
  await f.client.query(`INSERT INTO public.media_assets(factory_id,object_key,mime_type,size_bytes,sha256)
    VALUES ($1,$2,'image/png',12,$2)`, [factory, key]);
  assert.equal(await worker.processOne(tenant), undefined);
  assert.equal(remove.mock.callCount(), 0);
  await f.client.query('DELETE FROM public.media_assets WHERE object_key=$1', [key]);
  assert.equal(await worker.processOne(tenant), 'purged');
  assert.equal(remove.mock.callCount(), 1);
  assert.equal(await worker.processOne(tenant), undefined);
});

test('archive discovery only includes still-closed production lots within the owner factory', async t => {
  const f = await intakeFixture();
  t.after(() => f.close());
  const { tenant, factory, siblingFactory, lot, secondLot, siblingLot, owner } = f.ids;
  await f.client.query(`INSERT INTO sobatnira.lot_closures(tenant_id,factory_id,lot_id,is_synthetic,closed_by,closed_at)
    VALUES ($1,$2,$3,false,$7,clock_timestamp()-interval '6 years'),
      ($1,$2,$4,false,$7,clock_timestamp()-interval '3 months'),
      ($1,$5,$6,false,$7,clock_timestamp()-interval '6 years')`,
  [tenant, factory, lot, secondLot, siblingFactory, siblingLot, owner]);
  const path = f.root + '/retention/archives';
  const get = suffix => f.request(path + suffix, 'GET', undefined, 'fixture-owner');
  const list = await get('');
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.archives.map(row => [row.lotId, row.status]), [[lot, 'CLASSIFICATION_REQUIRED']]);
  assert.equal((await get('/' + lot)).body.lotId, lot);
  assert.equal((await get('/' + siblingLot)).status, 404);
  await f.client.query(`UPDATE sobatnira.lot_closures SET reopened_at=clock_timestamp(),reopened_by=$2,
    reopen_reason='Synthetic correction' WHERE lot_id=$1`, [lot, owner]);
  assert.deepEqual((await get('')).body.archives, []);
});
