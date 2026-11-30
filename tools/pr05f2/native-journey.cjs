const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { createWriteStream } = require('node:fs');
const { readFile, writeFile } = require('node:fs/promises');
const { createServer } = require('node:net');
const { delimiter, join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

async function withNativeOcr(context, fn) {
  const listener = createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
  const origin = 'http://127.0.0.1:' + port;
  const scripts = join(context.root, 'tools/pr05f2');
  const ai = join(context.root, 'apps/ai');
  const png = join(context.stageDir, 'generated-production.png');
  const stop = join(context.stageDir, 'stop-native');
  const log = createWriteStream(join(context.evidenceDir, 'native-fastapi.log'));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|PATH|TEMP|TMP|USERPROFILE|LOCALAPPDATA|APPDATA|HOMEDRIVE|HOMEPATH|HOME|PROGRAMFILES(?:\(X86\))?|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|LD_LIBRARY_PATH)$/i.test(key)));
  Object.assign(env, {
    PYTHONPATH: [join(scripts, 'offline'), ai].join(delimiter), PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK: 'True',
    PYTHONUNBUFFERED: '1',
    SOBATNIRA_MODE: 'local', OCR_PRODUCTION_PARSER: 'layout-first', OCR_EXACT_RASTER_CACHE: 'true',
    AI_SERVICE_INTERNAL_TOKEN: context.ai, OCR_MEDIA_BASE_URL: context.base,
  });
  const child = spawn(context.python, ['-B', join(scripts, 'native-server.py'), String(port), png, stop],
    { cwd: ai, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let spawnError;
  child.on('error', error => { spawnError = error; });
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  const closed = new Promise(resolve => child.once('close', resolve));
  const previous = process.env.AI_SERVICE_BASE_URL;
  try {
    let ready = false;
    for (let attempt = 0; attempt < 450; attempt++) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null) throw new Error('Local FastAPI exited before readiness');
      const response = await fetch(origin + '/health', { signal: AbortSignal.timeout(500) }).catch(() => null);
      if (response?.ok) {
        assert.equal((await response.json()).service, 'sobatnira-ai');
        ready = true;
        break;
      }
      await delay(200);
    }
    assert.ok(ready, 'Local native FastAPI did not become ready');
    return await fn({ origin, png, useNative() { process.env.AI_SERVICE_BASE_URL = origin; } });
  } finally {
    process.env.AI_SERVICE_BASE_URL = previous;
    await writeFile(stop, '');
    const timeout = setTimeout(() => {
      if (process.platform === 'win32' && child.pid) {
        spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      } else child.kill();
    }, 8_000);
    timeout.unref();
    await closed;
    clearTimeout(timeout);
    await new Promise(resolve => log.end(resolve));
  }
}

const display = (agent, provider, task, execution, correlation, input, output, evidence, validation,
  human_review, started, finished, retry_count, lifecycle_status, error = null) => ({
  agent, provider, task_id: task, execution_id: execution, correlation_id: correlation,
  status: 'PASS', lifecycle_status, started_at: new Date(started).toISOString(),
  completed_at: new Date(finished).toISOString(), duration_ms: Math.max(0, Math.round(finished - started)),
  retry_count, input, output, evidence, validation, human_review, error,
});

async function runNativeJourney(c) {
  const { bridge, http, row, q, wa, mobile, faPath, period, event, phone, ownerPhone, hdr,
    doc, blob, task, guard, quote, count, approveFixture, step, setStage, worker, exporter } = c;
  return withNativeOcr(c, async native => {
    setStage('Native E2E authorized signed intake fixture');
    const unlocked = ['public.document_approvals', 'sobatnira.intake_records', 'sobatnira.sugarcane_stock_movements'];
    for (const table of unlocked) assert.ok(guard.includes(table));
    for (const table of unlocked) await q('ALTER TABLE ' + quote(table) + ' DISABLE TRIGGER audit_no_official_write');
    try { await approveFixture(); }
    finally {
      for (const table of unlocked) await q('ALTER TABLE ' + quote(table) + ' ENABLE TRIGGER audit_no_official_write');
    }
    for (const table of guard) {
      assert.equal(await count(table), Number(unlocked.includes(table)), table);
    }
    step('Explicit synthetic human signed one intake before agent run', { guardedBaselineRows: unlocked.length });

    setStage('Production capture and provider fault before native retry');
    const started = Date.now();
    const bytes = await readFile(native.png);
    const sha = createHash('sha256').update(bytes).digest('hex');
    const inbound = { ...event('native-sheet', 'BARU'), media: [{ path: native.png, contentType: 'image/png' }] };
    const duplicate = await Promise.all([bridge.handle(inbound, {}), bridge.handle(inbound, {})]);
    for (const reply of duplicate) assert.match(reply.text, /Foto diterima|sudah tercatat/);
    const production = await row(`SELECT d.id AS document_id,r.id AS revision_id,a.id AS asset_id,a.sha256,
      j.id AS job_id FROM source_documents d JOIN document_revisions r ON r.id=d.current_revision_id
      JOIN document_jobs j ON j.revision_id=r.id JOIN document_submissions s ON s.id=r.submission_id
      JOIN media_assets a ON a.id=s.media_asset_id WHERE d.id<>$1`, [doc.document_id]);
    assert.equal(production.sha256, sha);
    assert.equal(await count('document_jobs'), 2);
    c.injectOcrFault(429);
    assert.equal(await worker.processOne(), true);
    assert.equal((await row('SELECT status FROM document_jobs WHERE id=$1', [production.job_id])).status, 'QUEUED');
    assert.equal(await worker.processOne(), false);
    await q('UPDATE document_jobs SET available_at=now() WHERE id=$1', [production.job_id]);
    native.useNative();
    assert.deepEqual((await Promise.all([worker.processOne(), worker.processOne()])).sort(), [false, true]);
    const attempts = (await q(`SELECT id,attempt,error_code,completed_at,envelope FROM extraction_attempts
      WHERE job_id=$1 ORDER BY attempt`, [production.job_id])).rows;
    assert.deepEqual(attempts.map(a => [a.attempt, a.error_code]), [[1, 'OCR_RATE_LIMITED'], [2, null]]);
    const successful = attempts[1];
    const envelope = successful.envelope;
    assert.equal(envelope.status, 'PARTIAL');
    assert.equal(envelope.processing.ocr_engine, 'PADDLEOCR');
    assert.equal(envelope.processing.layout_parser, 'layout-first');
    assert.equal(envelope.processing.source_sha256, sha);
    assert.equal(envelope.request_id, successful.id);
    const original = (await row('SELECT extraction FROM document_revisions WHERE id=$1', [production.revision_id])).extraction;
    const { cane_blocks } = original;
    assert.deepEqual(cane_blocks.map(b => b.batches.length), [3, 3]);
    assert.equal(cane_blocks[0].kloter_match.status, 'CANDIDATE');
    assert.equal(cane_blocks[0].kloter_match.candidate_kloter_id, c.lot);
    assert.notEqual(cane_blocks[1].kloter_match.candidate_kloter_id, c.lot);
    const trusted = cane_blocks.flatMap(b => b.batches).filter(r => r.output_verification?.photo);
    assert.ok(trusted.length >= 1 && trusted.length < 6, 'Fixture must exercise proof and abstention');
    for (const batch of trusted) {
      const proof = batch.output_verification.photo;
      assert.strictEqual(proof.source_asset_id, production.asset_id);
      assert.strictEqual(proof.revision_id, production.revision_id);
      assert.strictEqual(proof.source_sha256, sha);
      assert.equal(batch.output.grade.normalized_value, 'AP');
      assert.ok(batch.output.hasil_kg.normalized_value >= 21);
    }
    const executions = [display('DocumentProcessor', 'FastAPI and PaddleOCR CPU', production.job_id,
      successful.id, production.revision_id, 'Generated ruled production sheet', 'Six production rows extracted',
      ['ocr-attempt-record', 'original-image-digest', 'same-row-proof'], 'Original-frame geometry checked',
      'Ambiguous row held for clarification', started, +successful.completed_at, 1, 'COMPLETED', 'ocr_rate_limited')];
    step('Native PaddleOCR, candidate matching and fenced retry', { rows: 6, photoVerifiedRows: trusted.length,
      retryCount: 1, matchingIntakeCandidates: 1, sourceSha256: sha });

    setStage('Native output human clarification and scoped draft');
    const reviewStart = Date.now();
    let revision = production.revision_id;
    let answerCount = 0;
    let priorReceipt;
    const operatorStatus = async () => (await http(wa('documents/' + production.document_id + '/revisions/' + revision),
      { headers: { ...hdr, 'X-Operator-Phone': phone } })).value;
    let current = await operatorStatus();
    assert.equal(current.can_confirm, false);
    assert.match(current.pending_question.field_path, /\.output\./);
    await http(wa('text-events'), { method: 'POST', headers: { ...hdr, 'Idempotency-Key': 'baileys:native-early' },
      status: 409, body: { event: c.inboundText('native-early'),
        action: { action: 'CONFIRM', document_id: production.document_id, revision_id: revision } } });
    while (current.pending_question && answerCount < 12) {
      const match = /^cane_blocks\.(\d+)\.batches\.(\d+)\.output\.(grade|hasil_kg)$/.exec(current.pending_question.field_path);
      assert.ok(match, 'Unexpected synthetic clarification: ' + current.pending_question.field_path);
      const [, block, rowIndex, key] = match;
      const value = key === 'grade' ? 'AP' : String(21 + 3 * Number(block) + Number(rowIndex));
      const receipt = 'native-question-' + answerCount;
      if (answerCount === 0) {
        let dispatches=0;
        assert.equal(await bridge.deliverNotice(async () => {dispatches++;return undefined;}), true);
        const pending = await row(`SELECT id,status,attempts,claim_token,dispatch_claim FROM whatsapp_notices WHERE revision_id=$1`, [revision]);
        assert.equal(pending.status,'UNKNOWN_DELIVERY');
        assert.equal(pending.attempts,1);
        assert.equal(pending.claim_token,null);
        assert.ok(pending.dispatch_claim);
        assert.equal((await operatorStatus()).notice_retry_available,false);
        assert.equal(await bridge.deliverNotice(async ()=>{dispatches++;}), false);
        assert.equal(dispatches,1);
        const late=await http(wa('notices/'+pending.id+'/result'),{method:'POST',headers:hdr,body:{
          claim_token:pending.dispatch_claim,outcome:'SENT',provider_message_id:receipt,question_id:current.pending_question.id,
        }});
        assert.equal(late.value.acknowledged,true);
      } else {
        assert.equal(await bridge.deliverNotice(async ({ to, text }) => {
          assert.equal(to, phone);
          assert.match(text, /Perlu dicek/);
          return receipt;
        }), true);
      }
      if (priorReceipt) {
        const stale = await bridge.handle(event('native-stale-' + answerCount, 'JAWAB 999', priorReceipt), {});
        assert.match(stale.text, /Balas ringkasan otomatis/);
      }
      const answer = await bridge.handle(event('native-answer-' + answerCount, 'JAWAB ' + value, receipt), {});
      assert.match(answer.text, /Jawaban tersimpan/);
      priorReceipt = receipt;
      answerCount += 1;
      revision = (await row('SELECT current_revision_id FROM source_documents WHERE id=$1', [production.document_id])).current_revision_id;
      current = await operatorStatus();
    }
    assert.ok(answerCount >= 2 && current.can_confirm);
    const confirmation = 'native-confirmation';
    assert.equal(await bridge.deliverNotice(async () => confirmation), true);
    for (let i = 0; i < 2; i++) {
      const reply = await bridge.handle(event('native-confirm', 'KONFIRMASI', confirmation), {});
      assert.match(reply.text, /masuk antrean admin/);
    }
    const pending = await row('SELECT id,revision_id,status FROM admin_review_tasks WHERE document_id=$1', [production.document_id]);
    assert.equal(pending.status, 'PENDING_VALIDATION');
    assert.equal(pending.revision_id, revision);
    const detail = mobile('review-tasks/' + pending.id);
    await http(detail, { actor: 'other', status: 404 });
    await http(detail + '/assets/' + blob, { actor: 'admin', status: 404 });
    const draft = (await http(detail, { actor: 'admin' })).value;
    assert.equal(draft.extraction.cane_blocks[0].kloter_match.candidate_kloter_id, c.lot);
    assert.equal(draft.extraction.cane_blocks[0].batches[0].output.grade.normalized_value, 'AP');
    assert.equal(draft.extraction.cane_blocks[0].batches[0].output.hasil_kg.normalized_value, 21);
    assert.equal((await row('SELECT count(*)::int AS n FROM document_approvals WHERE document_id=$1', [production.document_id])).n, 0);
    assert.equal((await row('SELECT count(*)::int AS n FROM operator_confirmations WHERE revision_id=$1', [revision])).n, 1);
    executions.push(display('OpenClaw Operator', 'Synthetic WhatsApp transport', pending.id, revision,
      production.document_id, 'Ambiguous production row', 'One pending validation task',
      ['clarification-history', 'review-task-record'], 'Both outputs verified via the operator workflow',
      'Authorized reviewer approval still required', reviewStart, Date.now(), 1, 'PENDING_VALIDATION', 'missing_receipt'));
    step('Human clarification, stale denial and one guarded draft', { answerCount, sameFactoryForeignAsset: 404,
      otherFactory: 404, reviewStatus: pending.status, ambiguousNoticesReconciled: 1, duplicateSends: 0 });

    setStage('Native journey owner report and durable history');
    const reportStart = Date.now();
    const owner = (messageId, body) => bridge.handle(event(messageId, body, undefined, ownerPhone), {});
    const lineage = await owner('native-owner-lineage', 'ASISTEN telusuri dokumen ' + production.document_id);
    assert.match(lineage.text, /Referensi permintaan:/);
    assert.match(lineage.text, /PENDING_VALIDATION/);
    for (let i = 0; i < 2; i++) assert.match((await owner('native-owner-report', 'ASISTEN buat laporan 2026-11-16')).text, /sedang diproses/);
    const report = await row('SELECT id FROM sobatnira.report_exports WHERE delivery_target IS NOT NULL ORDER BY created_at DESC LIMIT 1');
    assert.equal(await exporter.processOne(), true);
    const filename = faPath + '/report-exports/' + report.id;
    const snapshot = (await http(filename + '/snapshot', { actor: 'owner' })).value;
    assert.equal(snapshot.status, 'READY');
    assert.equal(snapshot.snapshot.totals.batchCount, 0);
    for (const ext of ['pdf', 'xlsx']) {
      const downloaded = (await http(filename + '/files/' + ext, { actor: 'owner' })).value;
      assert.ok(downloaded.length > 100, ext);
      assert.equal(downloaded.subarray(0, ext === 'pdf' ? 4 : 2).toString(), ext === 'pdf' ? '%PDF' : 'PK');
    }
    assert.ok(await bridge.deliverReportNotice(async () => 'native-report-receipt'));
    const audit = (await q('SELECT action,details FROM audit_events WHERE document_id=$1 ORDER BY created_at,id', [production.document_id])).rows;
    assert.ok(audit.some(e => e.action === 'OCR_RETRY_SCHEDULED' && e.details.job_id === production.job_id &&
      e.details.request_id === attempts[0].id));
    assert.ok(audit.some(e => e.action === 'OPERATOR_CONFIRMED'));
    assert.equal((await row('SELECT count(*)::int AS n FROM sobatnira.report_exports')).n, 3);
    executions.push(display('Owner Assistant', 'NestJS private PDF and XLSX', report.id, report.id, null,
      'Scoped owner lineage and dated report request', 'Private PDF and XLSX ready',
      ['report-snapshot', 'pdf-artifact', 'xlsx-artifact'], 'Pending production excluded from official totals',
      'Production draft remains pending', reportStart, Date.now(), 0, 'READY'));
    for (const table of guard) assert.equal(await count(table), Number(unlocked.includes(table)), table);
    step('Owner report, correlated audit and unchanged guarded baseline', { reportStatus: 'READY',
      officialProductionBatches: 0, officialNewApprovals: 0, protectedTables: guard.length });
    return { executions, jobId: production.job_id, revisionId: production.revision_id,
      attemptIds: attempts.map(a => a.id), auditActions: audit.map(a => a.action), guardBaseline: unlocked };
  });
}

module.exports = { runNativeJourney, display };
