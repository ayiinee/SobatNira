const { randomUUID } = require('node:crypto');

const HEX = 'a'.repeat(64);

// Synthetic usage fixture, written inside the caller's open transaction. Returns the ids the tests need.
async function buildUsageFixture(client) {
  const [T1, F1, adminId, operatorId, D1, D2, R1, R2, L1, M1, M2, N1, N2] = Array.from({ length: 13 }, () => randomUUID());
  const ids = { T1, F1, D1, D2, R1, M1, adminId };
  const phone = '+62' + String(Math.floor(Math.random() * 1e9)).padStart(9, '1');
  await client.query("INSERT INTO auth.users(id, aud, role, email, created_at, updated_at) VALUES ($1, 'authenticated', 'authenticated', $2, now(), now())", [adminId, `synthetic-${adminId}@example.invalid`]);
  await client.query("INSERT INTO sobatnira.tenants(id, name) VALUES ($1, 'Usage')", [T1]);
  await client.query("INSERT INTO sobatnira.factories(id, tenant_id, name) VALUES ($1, $2, 'F1')", [F1, T1]);
  await client.query("INSERT INTO operator_contacts(id, factory_id, display_name, phone_e164) VALUES ($1, $2, 'Op', $3)", [operatorId, F1, phone]);
  for (const d of [D1, D2]) {
    await client.query("INSERT INTO source_documents(id, factory_id, document_type) VALUES ($1, $2, 'TRUCK_ARRIVAL_NOTE')", [d, F1]);
  }
  const photo = async (documentId, at, sizeBytes) => {
    const [message, media, submission] = [randomUUID(), randomUUID(), randomUUID()];
    await client.query("INSERT INTO whatsapp_inbound_messages(id, operator_id, provider_message_id, event, fingerprint) VALUES ($1::uuid, $2, $1::text, '{}', 'synthetic')", [message, operatorId]);
    await client.query("INSERT INTO media_assets(id, factory_id, object_key, mime_type, size_bytes, sha256) VALUES ($1::uuid, $2, $1::text, 'image/png', $3, 'synthetic')", [media, F1, sizeBytes]);
    await client.query('INSERT INTO document_submissions(id, document_id, inbound_message_id, media_asset_id, created_at) VALUES ($1, $2, $3, $4, $5)', [submission, documentId, message, media, at]);
    return submission;
  };
  const revision = async (documentId, submissionId, version) => {
    const id = randomUUID();
    await client.query('INSERT INTO document_revisions(id, document_id, submission_id, version) VALUES ($1, $2, $3, $4)', [id, documentId, submissionId, version]);
    return id;
  };
  const approve = (documentId, revisionId, at) => client.query(
    'INSERT INTO document_approvals(document_id, revision_id, user_id, approved_at) VALUES ($1, $2, $3, $4)', [documentId, revisionId, adminId, at]);
  const attempt = async (revisionId, status, envelope, errorCode, at) => {
    const job = randomUUID();
    await client.query('INSERT INTO document_jobs(id, revision_id, status) VALUES ($1, $2, $3)', [job, revisionId, status]);
    await client.query('INSERT INTO extraction_attempts(id, job_id, attempt, envelope, error_code, completed_at) VALUES ($1, $2, 1, $3, $4, $5)',
      [randomUUID(), job, envelope, errorCode, at]);
  };

  // D1: two photos, approved twice (r1 then r2); one attempt with a Gemini reread and token usage.
  await photo(D1, '2026-11-03T03:00Z', 500000000);
  const d1s = await photo(D1, '2026-11-03T03:05Z', 300000000);
  const d1r1 = await revision(D1, d1s, 1);
  const d1r2 = await revision(D1, d1s, 2);
  await approve(D1, d1r1, '2026-11-03T05:00Z');
  await approve(D1, d1r2, '2026-11-20T05:00Z');
  await attempt(d1r1, 'COMPLETED',
    { processing: { duration_ms: 900, reread_attempts: 2, token_usage: { total_tokens: 1500 } } }, null, '2026-11-03T03:10Z');
  // D2: approved on 2026-11-01 01:00 WIB (still October in UTC); its only attempt failed.
  const d2s = await photo(D2, '2026-10-31T17:30Z', 200000000);
  const d2r1 = await revision(D2, d2s, 1);
  await approve(D2, d2r1, '2026-10-31T18:00Z');
  await attempt(d2r1, 'FAILED', null, 'OCR_TIMEOUT', '2026-10-31T17:40Z');

  const report = (id, target, at) => client.query(`INSERT INTO sobatnira.report_exports(id, tenant_id, factory_id, requested_by,
    idempotency_key, input_hash, snapshot, delivery_target, created_at) VALUES ($1, $2, $3, $4, $5, 'synthetic', '{}', $6, $7)`,
  [id, T1, F1, adminId, randomUUID(), target, at]);
  await report(R1, 'synthetic-target', '2026-11-05T02:00Z');
  await report(R2, null, '2026-11-05T03:00Z');

  await client.query(`INSERT INTO sobatnira.whatsapp_links(id, tenant_id, factory_id, user_id, phone_digest, phone_sealed,
    code_digest, code_expires_at) VALUES ($1, $2, $3, $4, $5, 'synthetic', $5, now())`, [L1, T1, F1, adminId, HEX]);
  const message = (id, status, sentAt) => client.query(`INSERT INTO sobatnira.whatsapp_messages(id, tenant_id, factory_id, link_id,
    kind, text, status, sent_at) VALUES ($1, $2, $3, $4, 'NEWS', 'synthetic', $5, $6)`, [id, T1, F1, L1, status, sentAt]);
  await message(M1, 'SENT', '2026-11-06T02:00Z');
  await message(M2, 'QUEUED', null);

  // Notices carry no created_at column; available_at is their event time (see migration 050).
  const notice = (id, revisionId, status, at, receipt) => client.query(`INSERT INTO whatsapp_notices(id, revision_id, kind, status,
    available_at, provider_message_id) VALUES ($1, $2, 'OCR_RESULT', $3, $4, $5)`, [id, revisionId, status, at, receipt]);
  await notice(N1, d1r1, 'SENT', '2026-11-12T02:00Z', 'synthetic-wamid-n1');
  await notice(N2, d2r1, 'FAILED', '2026-11-12T03:00Z', null);
  return { ...ids, N1, d1r2, attempt };
}

module.exports = { buildUsageFixture };
