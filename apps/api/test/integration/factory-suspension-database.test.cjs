const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { Pool } = require('pg');
const { Database } = require('../../dist/documents/database.js');
const { DocumentProcessor } = require('../../dist/documents/processing.js');
const { OwnerAgentSessions } = require('../../dist/production/owner-agent.js');
const { ReportDelivery, sealReportTarget } = require('../../dist/production/report-delivery.js');
const { intakeFixture } = require('./intake-fixture.cjs');

// Suspending a factory or a tenant only flips is_active; every path must refuse it and resume on activation.
const token = 'synthetic-adapter-test-token-0123456789';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADklEQVQImWP4DwYMEAoAU7oL9W/sIDEAAAAASUVORK5CYII=', 'base64');

for (const kind of ['factory', 'tenant']) {
  test(`suspended ${kind} is refused on every path and its OCR jobs are not claimed`, {
    skip: !process.env.TEST_DATABASE_URL, timeout: 60_000,
  }, async (t) => {
    const schema = 'sobatnira_suspend_test_' + randomUUID().replaceAll('-', '');
    const admin = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
    const connection = new URL(process.env.TEST_DATABASE_URL);
    connection.searchParams.set('options', '-c search_path=' + schema);
    const folder = await mkdtemp(join(tmpdir(), 'sobatnira-suspend-media-'));
    const env = { DATABASE_URL: connection.toString(), DOCUMENT_WORKER_ENABLED: 'false', DOCUMENT_MEDIA_DIR: folder,
      WHATSAPP_ADAPTER_INTERNAL_TOKEN: token, OWNER_AGENT_ENABLED: 'true', REPORT_EXPORT_ENABLED: 'true',
      SOBATNIRA_MODE: 'legacy', SUPABASE_ANON_KEY: 'synthetic-supabase-key', R2_ENDPOINT: '', R2_ACCOUNT_ID: '', R2_ACCESS_KEY_ID: '', R2_SECRET_ACCESS_KEY: '' };
    const prior = Object.fromEntries([...Object.keys(env), 'SUPABASE_URL'].map((name) => [name, process.env[name]]));
    const superadmin = randomUUID();
    const run = randomUUID();
    // Unique per run: PGlite ignores search_path, so OCR tables are shared across runs.
    const phone = '+1202555' + String(Math.floor(Math.random() * 1e4)).padStart(4, '0');
    const reviewAuth = createServer((req, res) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ id: f.ids.admin, aud: 'authenticated' })); });
    let f;
    try {
      await admin.query('CREATE SCHEMA ' + schema);
      reviewAuth.listen(0, '127.0.0.1');
      await once(reviewAuth, 'listening');
      env.SUPABASE_URL = 'http://127.0.0.1:' + reviewAuth.address().port;
      Object.assign(process.env, env);
      f = await intakeFixture(true);
      const db = f.app.get(Database);
      await db.migrate();
      const q = (sql, values) => f.client.query(sql, values).then((r) => r.rows);
      const count = async (sql, values) => Number((await q(sql, values))[0].n);
      await q("INSERT INTO auth.users(id, aud, role, email) VALUES ($1, 'authenticated', 'authenticated', $2)",
        [superadmin, `synthetic-${superadmin}@example.invalid`]);
      await q('INSERT INTO sobatnira.platform_admins(user_id) VALUES ($1)', [superadmin]);
      const setActive = async (active) => {
        const target = kind === 'factory' ? f.ids.factory : f.ids.tenant;
        const [{ j }] = await q(`SELECT sobatnira.platform_set_${kind}_active($1, $2, 'h', $3, $4, 'uji suspend') AS j`,
          [superadmin, randomUUID(), target, active]);
        assert.deepEqual(j, { ok: true, isActive: active, changed: true });
      };
      const suspended = async (run) => {
        await setActive(false);
        try { await run(); } finally { await setActive(true); }
      };

      await q(`INSERT INTO operator_contacts (factory_id,display_name,phone_e164,active) VALUES ($1,'Operator uji',$2,true)`,
        [f.ids.factory, phone]);
      await q(`INSERT INTO review_memberships (user_id,factory_id,role) VALUES ($1,$2,'ADMIN'),($3,$2,'OWNER')`,
        [f.ids.admin, f.ids.factory, f.ids.owner]);
      const headers = { 'X-Internal-Service-Token': token };
      const photo = (id) => {
        const body = new FormData();
        body.append('event', JSON.stringify({ provider: 'BAILEYS', provider_message_id: id, chat_id: 'SYNTHETIC-CHAT',
          sender_phone_e164: phone, provider_timestamp: '2026-11-16T03:30:00Z', message_type: 'IMAGE', quoted_message_id: null, caption: null }));
        body.append('media', new Blob([Buffer.concat([png, Buffer.from(id)])], { type: 'image/png' }), 'synthetic.png');
        return fetch(f.base + '/internal/v1/whatsapp/inbound', { method: 'POST', body, headers: { ...headers, 'Idempotency-Key': 'baileys:' + id } });
      };
      const accepted = await photo('suspend-seed-' + run);
      assert.equal(accepted.status, 202, await accepted.clone().text());
      const seed = await accepted.json();
      const sessions = f.app.get(OwnerAgentSessions);
      const grant = await f.request(f.root + '/owner-agent/sessions', 'POST', { phone }, 'fixture-owner');
      assert.equal(grant.status, 201, JSON.stringify(grant.body));
      const agent = (body) => fetch(f.base + '/internal/v1/whatsapp/owner-agent', { method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ chat: phone, phone, ...body }) });
      assert.equal((await agent({ action: 'connect', code: grant.body.code })).status, 200);
      const mobile = (path, args = {}) => fetch(f.base + '/api/v1/mobile/' + path, {
        ...args, headers: { Authorization: 'Bearer fixture-admin', ...args.headers } });
      const snapshot = async () => (await q(`SELECT
        (SELECT count(*) FROM source_documents WHERE factory_id=$1)::int AS documents,
        (SELECT count(*) FROM document_approvals a JOIN source_documents d ON d.id=a.document_id WHERE d.factory_id=$1)::int AS approvals,
        (SELECT count(*) FROM review_memberships WHERE active AND factory_id=$1)::int AS review,
        (SELECT count(*) FROM sobatnira.factory_memberships WHERE is_active AND factory_id=$1)::int AS factory,
        (SELECT count(*) FROM sobatnira.tenant_memberships WHERE is_active AND tenant_id=$2)::int AS tenant`, [f.ids.factory, f.ids.tenant]))[0];
      const before = await snapshot();

      await t.test('WhatsApp photo from an active operator of a suspended factory is refused and creates no source_documents row', async () => {
        await suspended(async () => {
          const response = await photo('suspend-refused-' + run);
          assert.equal(response.status, 403);
          assert.equal(await count('SELECT count(*) n FROM source_documents WHERE factory_id=$1', [f.ids.factory]), before.documents);
        });
        assert.equal((await photo('suspend-resumed-' + run)).status, 202);
      });

      await t.test('review queue and approve for an admin of a suspended factory return 403 or 404', async () => {
        const visible = async () => (await mobile('review-tasks?status=PENDING_VALIDATION').then((response) => response.json())).items.length;
        await q("INSERT INTO admin_review_tasks (document_id,revision_id,status) VALUES ($1,$2,'PENDING_VALIDATION')", [seed.document_id, seed.revision_id]);
        assert.ok(await visible() > 0);
        await suspended(async () => {
          // The queue is scoped to the caller's active access, so refusal shows as an empty list.
          assert.equal(await visible(), 0);
          const approve = await mobile(`documents/${seed.document_id}/validate`, { method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
            body: JSON.stringify({ revision_id: seed.revision_id, expected_version: 1, decision: 'VALIDATED' }) });
          assert.ok([403, 404].includes(approve.status), 'approve status ' + approve.status);
        });
      });

      await t.test('factory route GET /tenants/:t/factories/:f/lots returns 403', async () => {
        assert.equal((await f.request(f.root + '/lots')).status, 200);
        await suspended(async () => assert.equal((await f.request(f.root + '/lots')).status, 403));
      });

      await t.test('report export request returns 403 and report delivery skips the factory', async () => {
        const exports = f.root + '/report-exports';
        const delivery = f.app.get(ReportDelivery);
        const report = randomUUID();
        await q(`INSERT INTO sobatnira.report_exports(id,tenant_id,factory_id,requested_by,idempotency_key,input_hash,snapshot,
          status,artifacts,finished_at,delivery_target) VALUES ($1,$2,$3,$4,$5,'h','{}','READY','{}',clock_timestamp(),$6)`,
        [report, f.ids.tenant, f.ids.factory, f.ids.owner, randomUUID(), sealReportTarget({ phone, messageId: 'm1' })]);
        await q('INSERT INTO sobatnira.report_export_notices(report_id) VALUES ($1)', [report]);
        await suspended(async () => {
          assert.equal((await f.request(exports, 'POST', {}, 'fixture-owner')).status, 403);
          assert.deepEqual(await delivery.claim((sender) => sessions.access(sender)), { notice: null });
        });
        assert.equal((await q('SELECT status FROM sobatnira.report_export_notices WHERE report_id=$1', [report]))[0].status, 'FAILED');
      });

      await t.test('owner agent query for a suspended factory is refused', async () => {
        // The session was linked above while active; suspension must not let it keep answering.
        const query = (body) => agent({ action: 'query', query: 'total produksi kemarin', ...body });
        await suspended(async () => assert.equal((await query()).status, 403));
      });

      await t.test('a QUEUED OCR job of a suspended factory is not claimed by processOne; after activation it is claimed', async () => {
        // Only the seed job may be eligible: the OCR tables can hold jobs of other runs.
        await q(`UPDATE document_jobs SET available_at=CASE WHEN revision_id=$1 THEN now()-interval '1 second' ELSE now()+interval '1 day' END WHERE status='QUEUED'`, [seed.revision_id]);
        await suspended(async () => {
          assert.equal(await new DocumentProcessor(db).processOne(), false);
          const [job] = await q("SELECT status, attempts FROM document_jobs WHERE revision_id=$1", [seed.revision_id]);
          assert.deepEqual(job, { status: 'QUEUED', attempts: 0 });
        });
        assert.equal(await new DocumentProcessor(db).processOne(), true);
        assert.equal(await count("SELECT count(*) n FROM document_jobs WHERE attempts>0 AND revision_id=$1", [seed.revision_id]), 1);
      });

      await t.test('existing documents, approvals and memberships are unchanged after suspend and activate', async () => {
        const after = await snapshot();
        // The resumed photo added one document; everything else must match.
        assert.deepEqual({ ...after, documents: after.documents - 1 }, before);
        assert.equal(await count('SELECT count(*) n FROM sobatnira.platform_audit_events WHERE actor_user_id=$1', [superadmin]) % 2, 0);
      });
    } finally {
      try {
        if (f) {
          await f.client.query('DELETE FROM sobatnira.report_export_notices');
          await f.client.query('DELETE FROM sobatnira.report_exports WHERE tenant_id=$1', [f.ids.tenant]);
          await f.client.query('DELETE FROM sobatnira.owner_agent_sessions WHERE tenant_id=$1', [f.ids.tenant]);
          await f.client.query('DELETE FROM sobatnira.platform_audit_events WHERE actor_user_id=$1', [superadmin]);
          await f.client.query('DELETE FROM sobatnira.platform_requests WHERE actor_user_id=$1', [superadmin]);
          await f.client.query('DELETE FROM sobatnira.platform_admins WHERE user_id=$1', [superadmin]);
          await f.client.query('DELETE FROM auth.users WHERE id=$1', [superadmin]);
        }
        await f?.close();
      } finally {
        for (const [name, value] of Object.entries(prior)) {
          if (value === undefined) delete process.env[name];
          else process.env[name] = value;
        }
        reviewAuth.closeAllConnections();
        reviewAuth.close();
        try { await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); }
        finally { await admin.end(); await rm(folder, { recursive: true, force: true }); }
      }
    }
  });
}
