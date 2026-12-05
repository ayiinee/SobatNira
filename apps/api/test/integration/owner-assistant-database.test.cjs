// Owner Agents tab: attention read model and the assistant endpoint, against a rollback-only PostgreSQL fixture.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Database } = require('../../dist/documents/database');
const { intakeFixture } = require('./intake-fixture.cjs');
const { useTransactionFixture } = require('./database-fixture.cjs');

const period = { from: '2026-11-01T00:00:00.000Z', before: '2026-12-01T00:00:00.000Z' };

async function seedDocument(f, factory, status, issues) {
  const [operator, message, media, document, submission, revision] = Array.from({ length: 6 }, () => randomUUID());
  await f.client.query("INSERT INTO operator_contacts(id,factory_id,display_name,phone_e164) VALUES($1,$2,'Operator sintetis','+628'||floor(random()*100000000000)::bigint::text)", [operator, factory]);
  await f.client.query("INSERT INTO whatsapp_inbound_messages(id,operator_id,provider_message_id,event,fingerprint,received_at) VALUES($1::uuid,$2,$1::text,'{}','synthetic','2026-11-20T03:00:00Z')", [message, operator]);
  await f.client.query("INSERT INTO media_assets(id,factory_id,object_key,mime_type,size_bytes,sha256) VALUES($1::uuid,$2,$1::text,'image/png',1,'synthetic')", [media, factory]);
  await f.client.query("INSERT INTO source_documents(id,factory_id,document_type) VALUES($1,$2,'PRODUCTION_NOTE')", [document, factory]);
  await f.client.query('INSERT INTO document_submissions(id,document_id,inbound_message_id,media_asset_id) VALUES($1,$2,$3,$4)', [submission, document, message, media]);
  await f.client.query('INSERT INTO document_revisions(id,document_id,submission_id,version,issues) VALUES($1,$2,$3,1,$4)', [revision, document, submission, JSON.stringify(issues)]);
  await f.client.query('UPDATE source_documents SET current_revision_id=$2 WHERE id=$1', [document, revision]);
  await f.client.query('INSERT INTO admin_review_tasks(id,document_id,revision_id,status) VALUES($1,$2,$3,$4)', [randomUUID(), document, revision, status]);
  return document;
}

test('owner Agents: attention counts the whole period, the assistant stays owner-only and grounded', { timeout: 90_000 }, async () => {
  const db = new Database();
  try { await db.migrate(); } finally { await db.onModuleDestroy(); }
  const f = await intakeFixture(false, { BATCH_API_BASE_URL: '' });
  try {
    useTransactionFixture(f.app.get(Database), f.client);
    await f.client.query("INSERT INTO review_memberships(user_id,factory_id,role) VALUES($1,$2,'OWNER')", [f.ids.owner, f.ids.factory]);
    const layout = [{ code: 'UNKNOWN_LAYOUT', severity: 'ERROR', message: 'Template nota perlu ditinjau.' }];
    const held = [];
    for (let i = 0; i < 22; i++) held.push(await seedDocument(f, f.ids.factory, 'MANUAL_REVIEW_REQUIRED', layout));
    await seedDocument(f, f.ids.factory, 'VALIDATED', []);
    await seedDocument(f, f.ids.siblingFactory, 'MANUAL_REVIEW_REQUIRED', layout);

    const query = (body, token = 'fixture-owner', root = f.root) => f.request(root + '/capabilities/query', 'POST', body, token);
    const attention = await query({ operation: 'get_document_attention', arguments: { ...period, status: 'HELD' } });
    assert.equal(attention.status, 200, JSON.stringify(attention.body));
    const { result } = attention.body;
    assert.equal(result.matching, 22, 'counts are not limited to one page');
    assert.equal(result.items.length, 20);
    assert.equal(result.nextOffset, 20);
    assert.deepEqual(result.byStatus, { MANUAL_REVIEW_REQUIRED: 22, VALIDATED: 1 });
    assert.deepEqual(result.byReason, [{ code: 'UNKNOWN_LAYOUT', count: 22 }]);
    assert.equal(result.items[0].reasons[0].code, 'UNKNOWN_LAYOUT');
    const page = await query({ operation: 'get_document_attention', arguments: { ...period, status: 'HELD', offset: '20' } });
    assert.equal(page.body.result.items.length, 2);
    assert.equal(page.body.result.nextOffset, null);
    const one = await query({ operation: 'get_document_attention', arguments: { ...period, documentId: held[0] } });
    assert.equal(one.body.result.matching, 1);
    assert.equal((await query({ operation: 'get_document_attention', arguments: { ...period, status: 'DROP' } })).status, 400);
    assert.equal((await query({ operation: 'get_document_attention', arguments: period }, 'fixture-admin')).status, 403);

    const ask = (body, token = 'fixture-owner', root = f.root) => f.request(root + '/assistant', 'POST', body, token);
    const reasons = await ask({ page: 'nota', preset: 'held_reasons', context: { period } });
    assert.equal(reasons.status, 200, JSON.stringify(reasons.body));
    assert.match(reasons.body.answer, /^22 nota belum disahkan/);
    assert.match(reasons.body.answer, /Template nota belum dikenali: 22 nota/);
    assert.deepEqual(reasons.body.actions[1], { type: 'filter_reason', args: { issueCode: 'UNKNOWN_LAYOUT' }, label: 'Saring: Template nota belum dikenali' });
    const why = await ask({ page: 'nota', preset: 'why_held', context: { period, selection: { documentId: held[0] } } });
    assert.match(why.body.answer, /Pengesahan: perlu tinjauan manual/);
    assert.equal(why.body.actions.find(a => a.type === 'open_review').label, 'Buka di Pekerjaan');
    const changed = await ask({ page: 'analysis', preset: 'what_changed', context: { period } });
    assert.equal(changed.status, 200);
    assert.equal(changed.body.data_status, 'no_data');
    assert.equal((await ask({ page: 'analysis', preset: 'what_changed', context: { period } }, 'fixture-admin')).status, 403);
    assert.equal((await ask({ page: 'analysis', preset: 'what_changed', context: { period } }, 'fixture-owner', f.siblingRoot)).status, 403);
  } finally { await f.close(); }
});
