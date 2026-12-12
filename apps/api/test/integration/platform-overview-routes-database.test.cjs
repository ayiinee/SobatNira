const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { createServer } = require('node:http');
const test = require('node:test');
const { Client } = require('pg');
const { createApplication } = require('../../dist/application');
const { loadConfiguration } = require('../../dist/config/backend.config');
const { postgresClientOptions } = require('../../dist/database/postgres.config');
const { Database } = require('../../dist/documents/database');
const { DatabaseService } = require('../../dist/database/database.service');

const jwt = (payload) => ['{"alg":"HS256"}', JSON.stringify(payload), 'sig']
  .map((part, i) => i < 2 ? Buffer.from(part).toString('base64url') : part).join('.');
const AAL2 = jwt({ aal: 'aal2' });

test('overview numbers match the detail endpoints', async (t) => {
  const config = loadConfiguration();
  assert.ok(config.postgres, 'DATABASE_URL is required for this explicit integration test');
  assert.ok(['127.0.0.1', '[::1]', 'localhost'].includes(new URL(config.postgres.url).hostname),
    'Use a disposable loopback PostgreSQL server');
  const db = new Database();
  try { await db.migrate(); } finally { await db.onModuleDestroy(); }
  const client = new Client(postgresClientOptions(config));
  client.on('error', () => {});
  await client.connect();
  await client.query('BEGIN'); // the app's queries run on this connection, so everything rolls back
  const user = async (admin) => {
    const id = randomUUID();
    await client.query("INSERT INTO auth.users(id, aud, role, email, created_at, updated_at) VALUES ($1, 'authenticated', 'authenticated', $2, now(), now())", [id, `u-${id}@example.invalid`]);
    if (admin) await client.query('INSERT INTO sobatnira.platform_admins(user_id) VALUES ($1)', [id]);
    return id;
  };
  const adminId = await user(true);
  let current = adminId;
  const m = new Date(Date.now() + 7 * 3_600_000);
  const last = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  const tenantId = (await client.query("INSERT INTO sobatnira.tenants(name) VALUES ('PT Overview') RETURNING id")).rows[0].id;
  const factoryId = (await client.query("INSERT INTO sobatnira.factories(tenant_id, name) VALUES ($1, 'Pabrik Overview') RETURNING id", [tenantId])).rows[0].id;
  const planId = (await client.query(`INSERT INTO sobatnira.plans(code, name, note_quota, ai_report_quota, monthly_price, overage_note_price)
    VALUES ('OVW_1', 'Overview', 100, 5, 500000, 0) RETURNING id`)).rows[0].id;
  await client.query(`INSERT INTO sobatnira.factory_subscriptions(tenant_id, factory_id, plan_id, status, starts_on, created_by)
    VALUES ($1, $2, $3, 'ACTIVE', $4, $5)`, [tenantId, factoryId, planId, `${last}-01`, adminId]);
  await client.query(`INSERT INTO sobatnira.invoices(number, tenant_id, factory_id, period, amount, status, created_by)
    VALUES ($1, $2, $3, $4, 500000, 'PAID', $5)`, [`T-${randomUUID()}`, tenantId, factoryId, `${last}-01`, adminId]);
  await client.query(`INSERT INTO sobatnira.usage_events(tenant_id, factory_id, kind, quantity, idempotency_key, occurred_at)
    VALUES ($1, $2, 'NOTE_APPROVED', 1, $3, $4::date + interval '10 days')`, [tenantId, factoryId, randomUUID(), `${last}-01`]);

  // 4 approved notes in the tested month: 3 uncorrected, 1 with an admin correction.
  const field = (value, source) => ({ raw_value: String(value), normalized_value: value, status: 'READ', source });
  const extraction = (source) => ({ document_type: 'TRUCK_ARRIVAL_NOTE',
    header: { truck_plate: field('B 1234 XY', 'OCR'), arrival_date: field(`${last}-10`, 'OCR') },
    cane_blocks: [{ block_code: field('A1', 'OCR'), net_weight_kg: field(1, source) }] });
  const operatorId = (await client.query("INSERT INTO operator_contacts(factory_id, display_name, phone_e164) VALUES ($1, 'Op', $2) RETURNING id",
    [factoryId, '+62' + String(Math.floor(Math.random() * 1e9)).padStart(9, '1')])).rows[0].id;
  for (const source of ['OCR', 'OCR', 'OCR', 'ADMIN_CORRECTION']) {
    const doc = randomUUID(), message = randomUUID(), media = randomUUID(), submission = randomUUID(), revision = randomUUID();
    const at = `${last}-10T10:00+07`;
    await client.query("INSERT INTO source_documents(id, factory_id, document_type) VALUES ($1, $2, 'TRUCK_ARRIVAL_NOTE')", [doc, factoryId]);
    await client.query("INSERT INTO whatsapp_inbound_messages(id, operator_id, provider_message_id, event, fingerprint) VALUES ($1::uuid, $2, $1::text, '{}', 'synthetic')", [message, operatorId]);
    await client.query("INSERT INTO media_assets(id, factory_id, object_key, mime_type, size_bytes, sha256) VALUES ($1::uuid, $2, $1::text, 'image/png', 1, 'synthetic')", [media, factoryId]);
    await client.query('INSERT INTO document_submissions(id, document_id, inbound_message_id, media_asset_id, created_at) VALUES ($1, $2, $3, $4, $5)', [submission, doc, message, media, at]);
    await client.query('INSERT INTO document_revisions(id, document_id, submission_id, version, extraction, created_at) VALUES ($1, $2, $3, 1, $4, $5)', [revision, doc, submission, extraction(source), at]);
    await client.query('INSERT INTO document_approvals(document_id, revision_id, user_id, approved_at) VALUES ($1, $2, $3, $4)', [doc, revision, adminId, at]);
  }

  const authServer = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ id: current, aud: 'authenticated', email: 'synthetic@example.invalid' }));
  });
  authServer.listen(0, '127.0.0.1');
  await once(authServer, 'listening');
  const app = await createApplication({ envFile: false, env: {
    DATABASE_URL: config.postgres.url,
    SUPABASE_URL: `http://127.0.0.1:${authServer.address().port}`,
    SUPABASE_PUBLISHABLE_KEY: 'synthetic-publishable-key', LOG_LEVEL: 'silent', CONNECTION_TIMEOUT_MS: '2000' } });
  let queue = Promise.resolve(); // the controller queries in parallel; one pg client needs them in sequence
  app.get(DatabaseService).query = (sql, values) => (queue = queue.catch(() => {}).then(() => client.query(sql, values)));
  await app.listen(0, '127.0.0.1');
  const base = await app.getUrl();
  t.after(async () => {
    await app.close();
    authServer.closeAllConnections();
    await new Promise((done) => authServer.close(done));
    await client.query('ROLLBACK').catch(() => {});
    await client.end();
  });
  const get = (path) => fetch(base + path, { headers: { Authorization: `Bearer ${AAL2}` } });
  const ok = async (res) => { const text = await res.text(); assert.equal(res.status, 200, text); return JSON.parse(text); };

  await t.test('overview numbers equal the detail endpoints for the same month', async () => {
    const o = await ok(await get(`/platform/overview?month=${last}`));
    assert.equal(o.month, last);
    const q = `from=${o.from}&to=${o.to}`;
    const adoption = await ok(await get(`/platform/metrics/adoption?${q}`));
    const quality = await ok(await get(`/platform/metrics/ai-quality?${q}`));
    const costs = await ok(await get(`/platform/costs?month=${last}`));
    const quota = await ok(await get(`/platform/quota?month=${last}`));
    const revenue = await ok(await get(`/platform/metrics/revenue?from=${last}&to=${last}`));
    assert.equal(o.weeklyActiveFactories, adoption.weeklyActiveFactories);
    assert.equal(o.approvedNotes, 4);
    assert.equal(o.approvedNotes, quality.approved);
    assert.equal(o.noCorrectionShare, 0.75);
    assert.equal(o.noCorrectionShare, quality.approvedWithoutCorrection / quality.approved);
    assert.notEqual(o.revenue.mrr, '0.00');
    assert.equal(o.approvedWithoutCorrection, quality.approvedWithoutCorrection);
    assert.deepEqual([o.variableCost, o.costPerNote, o.missingRates], [costs.totals.variableCost, costs.totals.costPerNote, costs.totals.missingRates]);
    assert.deepEqual(o.quota, { exceeded: quota.items.filter((i) => i.level === 'EXCEEDED').length,
      warning: quota.items.filter((i) => i.level === 'WARNING').length, noPlan: quota.items.filter((i) => i.plan === null).length, total: quota.items.length });
    const r = revenue.months[0];
    assert.deepEqual(o.revenue, { mrr: r.mrr, payingTenants: r.payingTenants, logoChurn: r.logoChurn, nrr: r.nrr });
    assert.equal(revenue.from, last);
    assert.equal(o.revenue.payingTenants >= 1, true);
    const row = revenue.tenants.find((x) => x.tenantId === tenantId);
    assert.equal(row.invoiced, '500000.00');
  });

  await t.test('revenue rejects bad month ranges', async () => {
    assert.equal((await get('/platform/metrics/revenue?from=2025-05&to=2025-01')).status, 400);
  });

  await t.test('overview requires a platform admin', async () => {
    current = await user(false);
    assert.equal((await get('/platform/overview')).status, 403);
    assert.equal((await get('/platform/metrics/revenue')).status, 403);
    current = adminId;
  });
});
