import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { SCHEMA_VERSION, DocumentType, Envelope, Issue, Note, readEnvelope } from './contracts';
import { OcrWorkerDatabase } from './database';
import { audit, operatorTypeHint, Revision } from './intake';
import { hasNews, initializeProductionBatchIds, mergeProduction, resetProductionReferences } from './revisions';
import { attachToSheet, bookedLabels, PAGE_CONTINUED } from './sheet-attach';
import { attachIntakeCandidates } from './lot-candidates';
import { ignoreStickerLabelReading, resolveStickers, stickerProductionDate } from './sticker-match';
import { openClarifications } from './clarifications';
import { operatorChecks } from './operator-readiness';
import { enqueueNotice } from './notices';
import { AdaptivePoller, documentPollSettings } from './adaptive-poller';
import { bindPhotoOutput, withOutputIssues } from './output-evidence';
import { resolveSupplier } from './kloter-code';
import { jakartaDay } from './kloter-links';
import { asService } from '../auth/factory-principal';

type Job = { id: string; revision_id: string; attempts: number; claim_token: string; eligible_at: Date };
type Work = Revision & { created_at: Date; factory_id: string; document_type: DocumentType; parent_revision_id: string | null;
  document_type_hint: Exclude<DocumentType, 'UNKNOWN'> | null;
  media_asset_id: string; object_key: string; mime_type: string; sha256: string; explicit_new: boolean };
const MAX_ATTEMPTS = 3;
const TIMEOUT = 240_000;
const LEASE = TIMEOUT + 30_000;

@Injectable()
export class DocumentProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DocumentProcessor.name);
  private poller?: AdaptivePoller;
  private metricsTimer?: NodeJS.Timeout;
  private sampling?: Promise<void>;

  constructor(private readonly db: OcrWorkerDatabase) {}

  onModuleInit() {
    if (process.env.DOCUMENT_WORKER_ENABLED !== 'true') return;
    this.poller = new AdaptivePoller(() => this.processOne(), documentPollSettings(),
      () => this.logger.warn('Pekerjaan dokumen belum dapat diproses'));
    this.poller.start();
    this.metricsTimer = setInterval(() => {
      this.sampling ??= this.queueStatistics()
        .then(queue => { this.logger.debug({ event: 'ocr_queue', ...queue, ...this.poller?.statistics() }); })
        .catch(() => { this.logger.debug({ event: 'ocr_queue_sample_failed' }); })
        .finally(() => { this.sampling = undefined; });
    }, 30000);
    this.metricsTimer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.metricsTimer);
    await this.poller?.stop();
    await this.sampling;
  }

  async queueStatistics() {
    const { rows: [stats] } = await asService('ocr_worker',()=>this.db.query(`SELECT
      count(*) FILTER(WHERE status='QUEUED')::int AS queued,
      count(*) FILTER(WHERE status='PROCESSING')::int AS processing,
      count(*) FILTER(WHERE status='PROCESSING' AND lease_until<=now())::int AS "expiredLeases",
      count(*) FILTER(WHERE attempts>1 OR (status='QUEUED' AND attempts>0))::int AS "activeRetries",
      max(greatest(0,extract(epoch FROM now() - CASE WHEN status='PROCESSING' THEN lease_until ELSE available_at END)*1000))
        FILTER(WHERE (status='QUEUED' AND available_at<=now()) OR (status='PROCESSING' AND lease_until<=now())) AS "oldestEligibleWaitMs"
      FROM document_jobs WHERE status IN ('QUEUED','PROCESSING')`));
    return stats;
  }

  processOne() { return asService('ocr_worker',()=>this.processClaim()); }

  private async processClaim() {
    const requestId = randomUUID();
    const task = await this.db.transaction(async (db) => {
      const { rows: [job] } = await db.query<Job>(`WITH candidate AS (
        SELECT j.id,CASE WHEN j.status='PROCESSING' THEN j.lease_until ELSE j.available_at END AS eligible_at
        FROM document_jobs j JOIN document_revisions r ON r.id=j.revision_id JOIN source_documents d ON d.id=r.document_id
        JOIN sobatnira.factories f ON f.id=d.factory_id JOIN sobatnira.tenants t ON t.id=f.tenant_id
        WHERE ((j.status='QUEUED' AND j.available_at<=now()) OR (j.status='PROCESSING' AND j.lease_until<=now()))
          AND f.is_active AND t.is_active ORDER BY j.available_at LIMIT 1 FOR UPDATE OF j SKIP LOCKED
        ) UPDATE document_jobs j SET status='PROCESSING',attempts=j.attempts+1,lease_until=now()+$2*interval '1 millisecond',
          claim_token=$1,execution_request_id=$3
          FROM candidate WHERE j.id=candidate.id RETURNING j.*,candidate.eligible_at`, [randomUUID(), LEASE, requestId]);
      if (!job) return null;
      const { rows: [work] } = await db.query<Work>(`SELECT r.*,d.factory_id,d.document_type,s.media_asset_id,s.explicit_new,a.object_key,a.mime_type,a.sha256
        ,COALESCE(NULLIF(d.document_type,'UNKNOWN'),${operatorTypeHint('r')}) AS document_type_hint
        FROM document_revisions r JOIN source_documents d ON d.id=r.document_id
        JOIN document_submissions s ON s.id=r.submission_id JOIN media_assets a ON a.id=s.media_asset_id
        WHERE r.id=$1`, [job.revision_id]);
      await db.query(`UPDATE document_revisions SET processing_status='PROCESSING' WHERE id=$1`, [work.id]);
      return { job, work };
    });
    if (!task) return false;
    const { job, work } = task;
    const startedAt = Date.now();
    const queueMs = Math.max(0, startedAt - work.created_at.getTime());
    const eligibleWaitMs = Math.max(0, startedAt - job.eligible_at.getTime());
    const started = performance.now();
    let result: Envelope | undefined;
    let errorCode: string | undefined;
    try {
      if (job.attempts > MAX_ATTEMPTS) throw new Error('OCR_LEASE_EXHAUSTED');
      result = await this.extract(work, requestId, job);
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      errorCode = error instanceof Error && error.name === 'TimeoutError' ? 'OCR_TIMEOUT' :
        ['INVALID_OCR_CONTRACT', 'OCR_INVALID_JSON', 'OCR_RATE_LIMITED', 'OCR_REQUEST_REJECTED',
          'OCR_LEASE_EXHAUSTED'].includes(code) ? code : 'OCR_UNAVAILABLE';
    }
    const extractionMs = Math.round(performance.now() - started);

    const outcome = await this.db.transaction(async (db) => {
      const { rowCount } = await db.query(`SELECT id FROM document_jobs WHERE id=$1 AND claim_token=$2
        AND status='PROCESSING' AND lease_until>clock_timestamp() FOR UPDATE`, [job.id, job.claim_token]);
      if (!rowCount) return;
      await db.query(`INSERT INTO extraction_attempts (id,job_id,attempt,envelope,error_code) VALUES ($1,$2,$3,$4,$5)`,
        [requestId, job.id, job.attempts, result ? JSON.stringify(result) : null, errorCode ?? null]);
      const { rows: [document] } = await db.query<{ current_revision_id: string }>(
        'SELECT current_revision_id FROM source_documents WHERE id=$1 FOR UPDATE', [work.document_id]);
      if (document?.current_revision_id !== work.id) {
        await db.query(`UPDATE document_jobs SET status='COMPLETED',lease_until=NULL,claim_token=NULL WHERE id=$1`, [job.id]);
        await db.query(`UPDATE document_revisions SET processing_status='MANUAL_REVIEW_REQUIRED',operator_status='NOT_REQUESTED'
          WHERE id=$1`, [work.id]);
        await audit(db, work, 'OCR_SUPERSEDED', null, { request_id: requestId });
        return 'SUPERSEDED';
      }
      if (!result && errorCode !== 'OCR_REQUEST_REJECTED' && job.attempts < MAX_ATTEMPTS) {
        const delay = 1_000 * 2 ** job.attempts + Math.floor(Math.random() * 500);
        await db.query(`UPDATE document_jobs SET status='QUEUED',available_at=now()+$2*interval '1 millisecond',lease_until=NULL,claim_token=NULL WHERE id=$1`, [job.id, delay]);
        await db.query(`UPDATE document_revisions SET processing_status='QUEUED' WHERE id=$1`, [work.id]);
        await audit(db, work, 'OCR_RETRY_SCHEDULED', null, { job_id: job.id, request_id: requestId,
          attempt: job.attempts, code: errorCode });
        return 'QUEUED';
      }

      let extraction = result?.extraction ?? null;
      let issues: Issue[] = (result?.issues ?? []).filter((issue) => typeof issue?.code === 'string' &&
        typeof issue.message === 'string' && ['INFO','WARNING','ERROR','BLOCKER'].includes(issue.severity));
      let status = !result ? 'FAILED_FINAL' : !extraction ? 'MANUAL_REVIEW_REQUIRED'
        : result.status === 'COMPLETED' ? 'EXTRACTED' : 'NEEDS_CLARIFICATION';
      if (!result) issues.push({ code: errorCode ?? 'OCR_UNAVAILABLE', severity: 'ERROR', message: 'Layanan ekstraksi tidak tersedia.' });
      if (extraction && work.document_type_hint && work.document_type_hint !== extraction.document_type) {
        issues.push({ code: 'DOCUMENT_TYPE_MISMATCH', severity: 'BLOCKER', message: 'Jenis foto berbeda dari dokumen yang dirujuk.' });
        extraction = null;
        status = 'MANUAL_REVIEW_REQUIRED';
      }
      if (extraction?.document_type === 'TRUCK_ARRIVAL_NOTE') issues.push(...await resolveSupplier(db, work.factory_id, extraction));
      if (extraction?.document_type === 'PRODUCTION_NOTE') {
        bindPhotoOutput(extraction, result?.processing.row_output_geometry, {
          revision_id: work.id, submission_id: work.submission_id, source_asset_id: work.media_asset_id,
          source_sha256: work.sha256,
        }, result?.processing.source_sha256);
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`production:${work.factory_id}`]);
        issues = await resolveStickers(db, work.factory_id, extraction, ignoreStickerLabelReading(extraction, issues));
        const { rows: [previous] } = await db.query<{ extraction: Note; recorded: boolean }>(`SELECT r.extraction,
            r.operator_status<>'PENDING' AS recorded FROM document_revisions r
          WHERE r.document_id=$1 AND r.version<$2 AND r.extraction->>'document_type'='PRODUCTION_NOTE'
            AND NOT EXISTS (SELECT FROM jsonb_array_elements(r.issues) i WHERE i->>'severity'='BLOCKER')
          ORDER BY r.version DESC LIMIT 1`, [work.document_id, work.version]);
        if (previous) {
          const merged = mergeProduction(previous.extraction, extraction, await bookedLabels(db, work.factory_id, work.document_id));
          extraction = merged.note;
          issues = await resolveStickers(db, work.factory_id, extraction, [...merged.follow(issues), ...merged.issues,
            ...(previous.recorded && hasNews(merged.issues) ? [PAGE_CONTINUED] : [])]);
        } else {
          const sheet = work.explicit_new || issues.some(issue => issue.severity === 'BLOCKER') ? null
            : await attachToSheet(db, work, extraction, issues);
          if (sheet?.outcome === 'NOTHING_NEW') {
            issues = [{ code: 'SHEET_ALREADY_RECORDED', severity: 'INFO', message: 'Semua isi foto ini sudah tercatat.' }];
            await db.query('UPDATE source_documents SET document_type=$2 WHERE id=$1', [work.document_id, extraction.document_type]);
            // The page already holds these rows; a second copy would count as another page with the same kloter.
            extraction = null;
            status = 'EXTRACTED';
          } else if (sheet?.outcome === 'ATTACHED') {
            work.document_id = sheet.documentId;
            work.version = sheet.version;
            extraction = sheet.note;
            issues = await resolveStickers(db, work.factory_id, extraction, sheet.issues);
          } else {
            if (sheet?.outcome === 'ASK') issues.push({ code: 'DOCUMENT_REFERENCE_REQUIRED', severity: 'BLOCKER',
              message: 'Tentukan apakah foto ini dokumen baru atau revisi dari dokumen yang sudah ada.' });
            if (issues.some(issue => issue.severity === 'BLOCKER')) resetProductionReferences(extraction);
            else initializeProductionBatchIds(extraction);
          }
        }
        if (extraction) {
          issues = stickerProductionDate(extraction, issues);
          issues.push(...await attachIntakeCandidates(db, work.factory_id, extraction));
          issues = withOutputIssues(extraction, issues, work.submission_id);
        }
      }
      const checks = extraction && operatorChecks(extraction, issues);
      if (checks && (checks.questions.size || checks.documentBlocked)) status = 'NEEDS_CLARIFICATION';
      const operatorStatus = checks && !checks.documentBlocked ? 'PENDING' : 'NOT_REQUESTED';
      if (extraction) await db.query('UPDATE source_documents SET document_type=$2 WHERE id=$1 AND current_revision_id=$3',
        [work.document_id, extraction.document_type, work.id]);
      await db.query(`UPDATE document_revisions SET extraction=$2,issues=$3,processing_status=$4,operator_status=$5 WHERE id=$1`,
        [work.id, extraction ? JSON.stringify(extraction) : null, JSON.stringify(issues), status, operatorStatus]);
      if (extraction && operatorStatus === 'PENDING') await openClarifications(db, work.id, extraction, issues);
      await db.query(`UPDATE document_jobs SET status=$2,lease_until=NULL,claim_token=NULL WHERE id=$1`,
        [job.id, !result || result.status === 'FAILED' ? 'FAILED' : 'COMPLETED']);
      if (status === 'MANUAL_REVIEW_REQUIRED' || status === 'FAILED_FINAL') {
        await db.query(`INSERT INTO admin_review_tasks (document_id,revision_id,status)
          SELECT id,$2,'MANUAL_REVIEW_REQUIRED' FROM source_documents WHERE id=$1 AND current_revision_id=$2`,
        [work.document_id, work.id]);
      }
      await enqueueNotice(db, work.id, 'OCR_RESULT');
      await audit(db, work, status, null, { job_id: job.id, attempt: job.attempts, request_id: requestId });
      return status;
    });
    if (outcome) this.logger.log({ event: 'ocr_attempt', jobId: job.id, revisionId: work.id, requestId, attempt: job.attempts,
      queueMs, eligibleWaitMs, extractionMs, outcome, errorCode, documentType: result?.extraction?.document_type ?? work.document_type,
      mediaMs: result?.processing.media_duration_ms, inferParseMs: result?.processing.infer_parse_duration_ms,
      serviceMs: result?.processing.duration_ms, rereadAttempts: result?.processing.reread_attempts,
      rereadMs: result?.processing.reread_duration_ms, visionModel: result?.processing.vision_model,
      visionPromptVersion: result?.processing.prompt_version });
    return true;
  }

  private async extract(work: Work, requestId: string, job: Job) {
    const token = process.env.AI_SERVICE_INTERNAL_TOKEN;
    if (!token) throw new Error('OCR_UNAVAILABLE');
    const base = process.env.AI_SERVICE_BASE_URL || process.env.AI_BASE_URL || 'http://127.0.0.1:8000';
    const ids = { request_id: requestId, document_id: work.document_id, submission_id: work.submission_id,
      revision_id: work.id, source_asset_id: work.media_asset_id };
    const response = await fetch(new URL('/internal/v1/ocr/extract', base), {
      method: 'POST', signal: AbortSignal.timeout(TIMEOUT), redirect: 'error',
      headers: { 'Content-Type': 'application/json', 'X-Internal-Service-Token': token },
      body: JSON.stringify({ request_id: ids.request_id, document_id: ids.document_id, submission_id: ids.submission_id,
        revision_id: ids.revision_id, factory_id: work.factory_id, schema_version: SCHEMA_VERSION, template_version: '1.0.0',
        document_type_hint: work.document_type_hint, captured_on: jakartaDay(work.created_at),
        ...(this.db.factoryIsolation && process.env.AI_EXECUTION_LEDGER_ENABLED==='true'
          ? {options:{checkpoint_gemini:true}} : {}),
        image: { asset_id: work.media_asset_id, object_key: work.object_key, mime_type: work.mime_type,
          ...(this.db.factoryIsolation ? {media_job_id:job.id,media_claim_id:job.claim_token} : {}) } }),
    });
    if (!response.ok) {
      if (response.status === 429) throw new Error('OCR_RATE_LIMITED');
      if (response.status >= 400 && response.status < 500 && response.status !== 408)
        throw new Error('OCR_REQUEST_REJECTED');
      throw new Error('OCR_UNAVAILABLE');
    }
    const body: unknown = await response.json().catch(error => {
      if (error instanceof SyntaxError) throw new Error('OCR_INVALID_JSON');
      throw error;
    });
    return readEnvelope(body, ids, work.sha256);
  }
}
