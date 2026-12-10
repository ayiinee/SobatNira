const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const { Client } = require('pg');
const { loadConfiguration } = require('../../dist/config/backend.config');
const { postgresClientOptions } = require('../../dist/database/postgres.config');
const { Database } = require('../../dist/documents/database');

const field = (value, source) => ({ raw_value: String(value), normalized_value: value, status: 'READ', source });
const extraction = (source) => ({
  document_type: 'TRUCK_ARRIVAL_NOTE',
  header: { truck_plate: field('B 1234 XY', 'OCR'), arrival_date: field('2026-11-01', 'OCR') },
  cane_blocks: [{ block_code: field('A1', 'OCR'), net_weight_kg: field(1, source) }],
});
const PLAIN = extraction('OCR');
const EXTRACTION_WITH_CORRECTION = extraction('ADMIN_CORRECTION');
const NOV = ["'2026-11-01T00:00+07'", "'2026-12-01T00:00+07'"].join(',');

test('platform metrics count first approvals once and handle empty factories', async () => {
  const config = loadConfiguration();
  assert.ok(config.postgres, 'DATABASE_URL is required for this explicit integration test');
  // The fixture writes synthetic rows, so it must never reach a shared or remote database.
  assert.ok(['127.0.0.1', '[::1]', 'localhost'].includes(new URL(config.postgres.url).hostname),
    'Use a disposable loopback PostgreSQL server');
  const db = new Database();
  try { await db.migrate(); } finally { await db.onModuleDestroy(); }
  const client = new Client(postgresClientOptions(config));
  client.on('error', () => {});
  const q = async (sql, values) => (await client.query(sql, values)).rows;
  const one = async (sql) => (await q(sql))[0].v;
  const [T, F1, F2, adminId, operatorId] = Array.from({ length: 5 }, () => randomUUID());
  const OPERATOR_PHONE = '+62' + String(Math.floor(Math.random() * 1e9)).padStart(9, '1');
  const runtimeRole = 'synthetic_platform_metrics_' + randomUUID().replaceAll('-', '');

  const photo = async (documentId, at) => {
    const [message, media, submission] = [randomUUID(), randomUUID(), randomUUID()];
    await client.query("INSERT INTO whatsapp_inbound_messages(id, operator_id, provider_message_id, event, fingerprint) VALUES ($1::uuid, $2, $1::text, '{}', 'synthetic')", [message, operatorId]);
    await client.query("INSERT INTO media_assets(id, factory_id, object_key, mime_type, size_bytes, sha256) VALUES ($1::uuid, $2, $1::text, 'image/png', 1, 'synthetic')", [media, F1]);
    await client.query('INSERT INTO document_submissions(id, document_id, inbound_message_id, media_asset_id, created_at) VALUES ($1, $2, $3, $4, $5)', [submission, documentId, message, media, at]);
    return submission;
  };
  const revision = async (documentId, submissionId, version, body, at) => {
    const id = randomUUID();
    await client.query('INSERT INTO document_revisions(id, document_id, submission_id, version, extraction, created_at) VALUES ($1, $2, $3, $4, $5, $6)', [id, documentId, submissionId, version, body, at]);
    return id;
  };
  const approve = (documentId, revisionId, at) => client.query(
    'INSERT INTO document_approvals(document_id, revision_id, user_id, approved_at) VALUES ($1, $2, $3, $4)', [documentId, revisionId, adminId, at]);
  const job = async (revisionId, status, availableAt = 'now()') => {
    const id = randomUUID();
    await client.query(`INSERT INTO document_jobs(id, revision_id, status, available_at) VALUES ($1, $2, $3, ${availableAt})`, [id, revisionId, status]);
    return id;
  };
  const attempt = (jobId, durationMs, reread, errorCode = null) => client.query(
    "INSERT INTO extraction_attempts(id, job_id, attempt, envelope, error_code, completed_at) VALUES ($1, $2, 1, $3, $4, '2026-11-10T08:00+07')",
    [randomUUID(), jobId, errorCode ? null : { status: 'COMPLETED', processing: { duration_ms: durationMs, reread_attempts: reread } }, errorCode]);

  try {
    await client.connect();
    await client.query('BEGIN');
    const aiBase = await one(`SELECT sobatnira.platform_ai_quality(${NOV},NULL) v`);
    const queuesBase = await one('SELECT sobatnira.platform_queues() v');
    const stuckBase = queuesBase.ocr.stuck;
    // Latency percentiles cannot be isolated per fixture, so the fixed November window must hold no other attempts.
    assert.equal(aiBase.attempts, 0, 'the synthetic November 2026 window must be free of other extraction attempts');

    await client.query("INSERT INTO auth.users(id, aud, role, email, created_at, updated_at) VALUES ($1, 'authenticated', 'authenticated', $2, now(), now())", [adminId, `synthetic-${adminId}@example.invalid`]);
    await client.query("INSERT INTO sobatnira.tenants(id, name, created_at) VALUES ($1, 'Metrics', '2026-10-01T00:00+07')", [T]);
    await client.query("INSERT INTO sobatnira.factories(id, tenant_id, name) VALUES ($1, $3, 'F1'), ($2, $3, 'F2')", [F1, F2, T]);
    await client.query("INSERT INTO operator_contacts(id, factory_id, display_name, phone_e164) VALUES ($1, $2, 'Op', $3)", [operatorId, F1, OPERATOR_PHONE]);
    const [D1, D2, D3, D4] = Array.from({ length: 4 }, () => randomUUID());
    for (const d of [D1, D2, D3, D4]) {
      await client.query("INSERT INTO source_documents(id, factory_id, document_type) VALUES ($1, $2, 'TRUCK_ARRIVAL_NOTE')", [d, F1]);
    }

    // D1: two photos, uncorrected v1 approved first; v2 with an admin correction is re-approved later.
    await photo(D1, '2026-11-01T08:00+07');
    const s1 = await photo(D1, '2026-11-01T09:00+07');
    const d1v1 = await revision(D1, s1, 1, PLAIN, '2026-11-01T09:30+07');
    await approve(D1, d1v1, '2026-11-01T10:00+07');
    const d1v2 = await revision(D1, s1, 2, EXTRACTION_WITH_CORRECTION, '2026-11-02T09:00+07');
    await approve(D1, d1v2, '2026-11-03T10:00+07');
    // D2: first approved in October, re-approved in November.
    const s2 = await photo(D2, '2026-10-15T08:00+07');
    const d2v1 = await revision(D2, s2, 1, PLAIN, '2026-10-15T09:00+07');
    await approve(D2, d2v1, '2026-10-15T10:00+07');
    const d2v2 = await revision(D2, s2, 2, PLAIN, '2026-11-05T09:00+07');
    await approve(D2, d2v2, '2026-11-05T10:00+07');
    // D3: the revision at first approval carries an admin correction.
    const s3 = await photo(D3, '2026-11-02T08:00+07');
    const d3v1 = await revision(D3, s3, 1, EXTRACTION_WITH_CORRECTION, '2026-11-02T08:10+07');
    await approve(D3, d3v1, '2026-11-02T08:30+07');
    // D4: still waiting in the OCR queue for 20 minutes.
    const s4 = await photo(D4, 'now()');
    const d4v1 = await revision(D4, s4, 1, null, 'now()');
    await job(d4v1, 'QUEUED', "now() - interval '20 minutes'");

    // In-flight jobs: a live lease is healthy even though available_at is old; an expired lease is stuck.
    for (const lease of ["now() + interval '5 minutes'", "now() - interval '1 minute'"]) {
      const doc = randomUUID();
      await client.query("INSERT INTO source_documents(id, factory_id, document_type) VALUES ($1, $2, 'TRUCK_ARRIVAL_NOTE')", [doc, F1]);
      const rev = await revision(doc, await photo(doc, 'now()'), 1, null, 'now()');
      await client.query(`INSERT INTO document_jobs(id, revision_id, status, available_at, lease_until, claim_token)
        VALUES ($1, $2, 'PROCESSING', now() - interval '20 minutes', ${lease}, $3)`, [randomUUID(), rev, randomUUID()]);
    }
    // A stale QUEUED WhatsApp message and report export.
    await client.query(`INSERT INTO sobatnira.whatsapp_messages(tenant_id, factory_id, operator_id, kind, text, available_at)
      VALUES ($1, $2, $3, 'NEWS', 'synthetic', now() - interval '20 minutes')`, [T, F1, operatorId]);
    await client.query(`INSERT INTO sobatnira.report_exports(tenant_id, factory_id, requested_by, idempotency_key, input_hash, snapshot, available_at)
      VALUES ($1, $2, $3, $4, 'synthetic', '{}', now() - interval '20 minutes')`, [T, F1, adminId, randomUUID()]);

    await attempt(await job(d1v1, 'COMPLETED'), 1000, 0);
    await attempt(await job(d1v2, 'COMPLETED'), 2000, 1);
    await attempt(await job(d3v1, 'COMPLETED'), 9000, 0);
    const failedJob = await job(d2v2, 'FAILED');
    await attempt(failedJob, null, null, 'SYNTHETIC_TIMEOUT');

    const a = await one(`SELECT sobatnira.platform_adoption(${NOV}) v`);
    const f1 = a.factories.find((f) => f.factoryId === F1), f2 = a.factories.find((f) => f.factoryId === F2);
    assert.equal(f1.approved, 2); // D1 and D3 once each; D2 was first approved in October
    assert.equal(f1.photos, 3);
    assert.equal(f1.revisedByAdmin, 1); // only D3: judged on the revision at first approval
    assert.equal(f1.medianMinutesToApprove, 75); // median of 120 (D1) and 30 (D3)
    // Distinct documents with an extracted revision and a COMPLETED job: D1 (two revisions) and D3. D2 v2's job FAILED, D4 has no extraction.
    assert.equal(f1.drafts, 2);
    assert.ok(f1.drafts <= f1.photos);
    assert.equal(f1.tenantName, 'Metrics');
    assert.equal(f1.activationDays, 14.4); // 2026-10-01 00:00 to 2026-10-15 10:00, Asia/Jakarta
    assert.equal(new Date(f1.lastApprovedAt).toISOString(), '2026-11-05T03:00:00.000Z');
    assert.equal(f1.inactive, true); // last approval is older than inactive_factory_days
    assert.deepEqual([f2.approved, f2.medianMinutesToApprove, f2.inactive], [0, null, true]);
    assert.deepEqual([f2.photos, f2.lastApprovedAt, f2.activationDays], [0, null, 14.4]);

    const ai = await one(`SELECT sobatnira.platform_ai_quality(${NOV},NULL) v`);
    assert.equal(ai.attempts - aiBase.attempts, 4);
    assert.equal(ai.failedAttempts - aiBase.failedAttempts, 1);
    assert.equal(ai.failedJobs - aiBase.failedJobs, 1);
    assert.equal(ai.approved - aiBase.approved, 2);
    assert.equal(ai.approvedWithoutCorrection - aiBase.approvedWithoutCorrection, 1);
    assert.equal(ai.adminCorrected - aiBase.adminCorrected, 1);
    assert.equal(ai.latencyP50Ms, 2000);
    assert.equal(ai.latencyP95Ms, 8300);
    assert.ok(Math.abs(ai.geminiFallbackShare - 1 / 3) < 1e-9);
    assert.ok(ai.topCorrectedFields.some((t) => t.documentType === 'TRUCK_ARRIVAL_NOTE'
      && t.path === 'cane_blocks.*.net_weight_kg' && t.admin >= 1));
    assert.equal(typeof ai.photosAlarm, 'boolean');
    const production = await one(`SELECT sobatnira.platform_ai_quality(${NOV},'PRODUCTION_NOTE') v`);
    assert.equal(production.attempts, 0);
    const empty = await one("SELECT sobatnira.platform_ai_quality('2020-01-01T00:00+07','2020-01-02T00:00+07',NULL) v");
    assert.deepEqual([empty.approved, empty.latencyP50Ms, empty.photosPerApprovedNote, empty.photosAlarm], [0, null, null, false]);

    const fields = await q('SELECT * FROM sobatnira.platform_corrected_fields($1)', [EXTRACTION_WITH_CORRECTION]);
    assert.deepEqual(fields, [{ path: 'cane_blocks.*.net_weight_kg', source: 'ADMIN_CORRECTION' }]);
    assert.deepEqual(await q('SELECT * FROM sobatnira.platform_corrected_fields($1)', [PLAIN]), []);

    const queues = await one('SELECT sobatnira.platform_queues() v');
    assert.equal(queues.ocr.stuck - stuckBase, 2); // D4 QUEUED 20 minutes ago + the expired lease; the live lease is not stuck
    assert.equal(queues.whatsapp.stuck - queuesBase.whatsapp.stuck, 1);
    assert.equal(queues.reports.stuck - queuesBase.reports.stuck, 1);
    assert.deepEqual(queues.ocr.failedRecent.find((f) => f.jobId === failedJob)?.errorCode, 'SYNTHETIC_TIMEOUT');
    assert.ok(queues.whatsapp && queues.reports, 'every queue section is present when its tables exist');
    const output = JSON.stringify([a, ai, queues]);
    assert.ok(!output.match(/"(extraction|envelope|phone_e164)"/));
    assert.ok(!output.includes(OPERATOR_PHONE));

    // OCR tables come from a separate runner: their absence yields empty metrics, not an error.
    await client.query('SAVEPOINT absent');
    for (const t of ['document_approvals', 'document_jobs', 'whatsapp_notices']) {
      await client.query(`ALTER TABLE public.${t} RENAME TO ${t}_absent`);
    }
    const bare = await one(`SELECT sobatnira.platform_adoption(${NOV}) v`);
    assert.equal(bare.factories.find((f) => f.factoryId === F1).approved, 0);
    const bareQueues = await one('SELECT sobatnira.platform_queues() v');
    assert.deepEqual([(await one(`SELECT sobatnira.platform_ai_quality(${NOV},NULL) v`)).attempts, bareQueues.ocr], [0, null]);
    assert.ok(bareQueues.whatsapp, 'sobatnira.whatsapp_messages keeps the whatsapp section without public tables');
    await client.query('ROLLBACK TO SAVEPOINT absent');

    // Runtime role: EXECUTE on the three metrics functions only, no table privilege.
    await client.query(`CREATE ROLE ${runtimeRole} NOLOGIN`);
    await client.query(`GRANT USAGE ON SCHEMA sobatnira TO ${runtimeRole}`);
    await client.query(`GRANT EXECUTE ON FUNCTION sobatnira.platform_adoption(timestamptz,timestamptz),
      sobatnira.platform_ai_quality(timestamptz,timestamptz,text), sobatnira.platform_queues() TO ${runtimeRole}`);
    await client.query(`SET LOCAL ROLE ${runtimeRole}`);
    assert.equal((await one(`SELECT sobatnira.platform_adoption(${NOV}) v`)).factories.find((f) => f.factoryId === F1).approved, 2);
    assert.equal((await one(`SELECT sobatnira.platform_ai_quality(${NOV},NULL) v`)).latencyP50Ms, 2000);
    assert.equal((await one('SELECT sobatnira.platform_queues() v')).ocr.stuck - stuckBase, 2);
    await client.query('RESET ROLE');

    const fns = ['platform_adoption(timestamptz,timestamptz)', 'platform_ai_quality(timestamptz,timestamptz,text)',
      'platform_queues()', 'platform_corrected_fields(jsonb)'];
    for (const role of ['anon', 'authenticated', runtimeRole]) {
      for (const fn of fns) {
        const expected = role === runtimeRole && fn !== 'platform_corrected_fields(jsonb)';
        assert.equal((await q('SELECT has_function_privilege($1, $2, $3) a', [role, 'sobatnira.' + fn, 'EXECUTE']))[0].a, expected, role + fn);
      }
    }
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    await client.end();
  }
});
