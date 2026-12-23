import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { enrollOpenOperator } from './open-operators';
import { createHash } from 'node:crypto';
import { PoolClient, QueryResult, QueryResultRow } from 'pg';
import { DocumentType, Field, fields, Inbound, Issue, Note, requireUuid, UUID } from './contracts';
import { Database } from './database';
import { MediaStorage } from './media';
import { previewBoxes, PreviewView, renderPreview } from './notice-preview';
import { correctField, initializeProductionBatchIds, joinSections } from './revisions';
import { assignKloterCode, assignMissingCodes, findKloter } from './kloter-code';
import { codeKey, kloterLinks } from './kloter-links';
import { closeClarifications, describeQuestion, openClarifications, Question } from './clarifications';
import { enqueueNotice } from './notices';
import { operatorChecks } from './operator-readiness';
import { confirmReadOutput, withOutputIssues } from './output-evidence';
import { officialCode } from './sticker-match';
import { enqueueReviewPush } from './review-push';
import { noteReported } from '../whatsapp/news';
import { ACTIVE_OPERATOR_FACTORY_SQL } from './production-access';

type Operator = { id: string; factory_id: string };
type PhotoPreparation = { factoryId: string; key: string | null; documentId?: string; revisionId?: string };
type PhotoAttempt = { outcome: Record<string, unknown> } | { pending: PhotoPreparation };
export type Revision = { id: string; document_id: string; submission_id: string; version: number;
  processing_status: string; operator_status: string; extraction: Note | null; issues: Issue[] };
type Action = { action: 'CONFIRM' | 'CORRECT' | 'ANSWER' | 'RETRY_OCR' | 'SELECT_DOCUMENT_TYPE' | 'MARK_NEW';
  document_id: string; revision_id: string;
  question_id?: string; field_path?: string; value?: unknown };
const digest = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
const json = (value: unknown) => JSON.stringify(value);

export const operatorTypeHint = (revisionAlias: string) => `(SELECT e.details->>'document_type' FROM audit_events e
  JOIN document_revisions selected ON selected.id=e.revision_id
  WHERE e.document_id=${revisionAlias}.document_id AND e.action='OPERATOR_DOCUMENT_TYPE_SELECTED'
    AND selected.submission_id=${revisionAlias}.submission_id ORDER BY selected.version DESC LIMIT 1)`;

function canSelectType(revision: Revision, documentType: DocumentType, hint: string | null, reviewStatus: string | null) {
  return documentType === 'UNKNOWN' && hint === null && reviewStatus === 'MANUAL_REVIEW_REQUIRED' &&
    revision.processing_status === 'MANUAL_REVIEW_REQUIRED' && !revision.extraction &&
    revision.issues.some(({ code }) => code === 'UNKNOWN_LAYOUT');
}

// Only inbound photos and provider-acknowledged bot notices can identify a quoted submission.
const quotedSubmission = `SELECT s.* FROM document_submissions s
  JOIN whatsapp_inbound_messages m ON m.id=s.inbound_message_id OR s.id=(m.outcome->>'submission_id')::uuid
  WHERE m.provider_message_id=$1 AND m.event->>'chat_id'=$2
  UNION
  SELECT s.* FROM whatsapp_notices n JOIN document_revisions r ON r.id=n.revision_id
  JOIN document_submissions s ON s.id=r.submission_id JOIN whatsapp_inbound_messages m ON m.id=s.inbound_message_id
  WHERE n.provider_message_id=$1 AND n.status='SENT' AND m.event->>'chat_id'=$2`;

function canRetake(revision: Revision) {
  const checks = revision.operator_status === 'PENDING' && revision.extraction
    ? operatorChecks(revision.extraction, revision.issues, revision.submission_id) : null;
  return revision.operator_status !== 'CONFIRMED' &&
    (['NEEDS_CLARIFICATION','MANUAL_REVIEW_REQUIRED','FAILED_FINAL'].includes(revision.processing_status) ||
      Boolean(checks?.questions.size || checks?.documentBlocked)) &&
    !revision.issues.some(({ code }) => code === 'DOCUMENT_REFERENCE_REQUIRED');
}

function workflowStatus(revision: Revision, reviewStatus: string | null, canConfirm: boolean, followUp: unknown) {
  if (reviewStatus === 'VALIDATED' || reviewStatus === 'PENDING_VALIDATION' ||
      reviewStatus === 'RETURNED_FOR_CORRECTION') return reviewStatus;
  if (revision.processing_status === 'QUEUED' || revision.processing_status === 'PROCESSING') return revision.processing_status;
  if (revision.processing_status === 'FAILED_FINAL') return 'FAILED_FINAL';
  if (revision.issues.some(({ code }) => code === 'SHEET_ALREADY_RECORDED')) return 'ALREADY_RECORDED';
  if (!revision.extraction) return 'MANUAL_REVIEW_REQUIRED';
  if (followUp) return 'RETURNED_FOR_CORRECTION';
  return canConfirm ? 'READY_TO_CONFIRM' : 'NEEDS_CLARIFICATION';
}

export async function audit(db: PoolClient, revision: Revision, action: string, actor: string | null = null, details: object = {}) {
  await db.query(`INSERT INTO audit_events (document_id, revision_id, action, actor_id, details)
    VALUES ($1, $2, $3, $4, $5)`, [revision.document_id, revision.id, action, actor, json(details)]);
}

export async function editRevision(db: PoolClient, base: Revision, next: Note, path: string, source: 'OPERATOR' | 'ADMIN') {
  const kept = base.issues.filter((issue) => issue.field_path !== path);
  // An operator can still take back a wrong kloter: their sections are joined by KIRIM.
  const issues = withOutputIssues(next, source === 'ADMIN' ? joinSections(next, kept) : kept, base.submission_id);
  const checks = operatorChecks(next, issues);
  const { rows: [revision] } = await db.query<Revision>(`INSERT INTO document_revisions
    (document_id, submission_id, parent_revision_id, version, processing_status, operator_status, extraction, issues)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`, [base.document_id, base.submission_id, base.id, base.version + 1,
    checks.questions.size || checks.documentBlocked ? 'NEEDS_CLARIFICATION' : 'EXTRACTED',
    source === 'ADMIN' ? 'NOT_REQUESTED' : 'PENDING', json(next), json(issues)]);
  await db.query('UPDATE source_documents SET current_revision_id=$2 WHERE id=$1', [base.document_id, revision.id]);
  await closeClarifications(db, base.id);
  if (source === 'OPERATOR') await openClarifications(db, revision.id, next, issues);
  return revision;
}

type Query = { query<T extends QueryResultRow = QueryResultRow>(sql: string, args?: unknown[]): Promise<QueryResult<T>> };

// Other production notes in the factory with a kloter code or sticker also written on this note. A kloter is cooked on one
// sheet, so a later photo with the same code is a follow-up or a duplicate even when the first note is validated.
export async function sameKloterDrafts(db: Query, factoryId: string, documentId: string, note: Note | null) {
  const blocks = note?.cane_blocks as Array<{ cane_label: Field; sticker?: Record<string, Field> }> | undefined ?? [];
  const value = (field?: Field) => field?.status === 'READ' ? field.normalized_value : null;
  const codes = blocks.map(block => codeKey(value(block.cane_label))).filter(Boolean);
  // A sticker without a known receipt is still recognised by its own date and weight.
  const stickers = blocks.flatMap(({ sticker }) => value(sticker?.receipt_date) && value(sticker?.net_weight_kg)
    ? [`${value(sticker!.receipt_date)} ${value(sticker!.net_weight_kg)}`] : []);
  if (!codes.length && !stickers.length) return [];
  const { rows } = await db.query<{ id: string }>(`SELECT d.id FROM source_documents d
    JOIN LATERAL (SELECT u.extraction FROM document_revisions u WHERE u.document_id=d.id AND u.extraction IS NOT NULL
      AND NOT EXISTS (SELECT FROM jsonb_array_elements(u.issues) i WHERE i->>'severity'='BLOCKER')
      ORDER BY u.version DESC LIMIT 1) r ON true
    WHERE d.factory_id=$1 AND d.id<>$2 AND d.document_type='PRODUCTION_NOTE'
      AND EXISTS (SELECT 1 FROM jsonb_array_elements(r.extraction->'cane_blocks') b
        WHERE upper(regexp_replace(b #>> '{cane_label,normalized_value}','[^[:alnum:]]','','g'))=ANY($3::text[])
          OR concat_ws(' ',b #>> '{sticker,receipt_date,normalized_value}',b #>> '{sticker,net_weight_kg,normalized_value}')=ANY($4::text[]))
    ORDER BY d.created_at DESC,d.id LIMIT 5`, [factoryId, documentId, codes, stickers]);
  return rows.map(({ id }) => id);
}

@Injectable()
export class Intake {
  constructor(private readonly db: Database, private readonly media: MediaStorage) {}

  private async operator(db: PoolClient, event: Inbound) {
    await enrollOpenOperator(db, event.sender_phone_e164);
    const { rows: [operator] } = await db.query<Operator>(`SELECT o.id,o.factory_id FROM operator_contacts o
      JOIN sobatnira.factories f ON f.id=o.factory_id JOIN sobatnira.tenants t ON t.id=f.tenant_id
      WHERE o.phone_e164=$1 AND o.active AND f.is_active AND t.is_active FOR UPDATE OF o FOR SHARE OF f,t`,
    [event.sender_phone_e164]);
    if (!operator) throw new ForbiddenException('OPERATOR_NOT_ACTIVE');
    return operator;
  }

  private async inbound(db: PoolClient, operator: Operator, event: Inbound, fingerprint: string, record = true) {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`inbound:${event.provider_message_id}`]);
    const { rows: [existing] } = await db.query(`SELECT * FROM whatsapp_inbound_messages WHERE provider_message_id=$1`, [event.provider_message_id]);
    if (existing) {
      if (existing.operator_id !== operator.id || existing.fingerprint !== fingerprint) throw new ConflictException('IDEMPOTENCY_MISMATCH');
      return { id: existing.id as string, duplicate: true, outcome: existing.outcome };
    }
    const { rows: [window] } = await db.query<{ count: number }>(`SELECT count(*)::int AS count FROM whatsapp_inbound_messages
      WHERE operator_id=$1 AND received_at>now()-interval '1 minute'`, [operator.id]);
    const limit = Number(process.env.WHATSAPP_MAX_INBOUND_PER_MINUTE ?? 30);
    if (window.count >= (Number.isSafeInteger(limit) && limit > 0 ? limit : 30)) throw new HttpException('OPERATOR_RATE_LIMIT', 429);
    if (!record) return { id: '', duplicate: false, outcome: null };
    const { rows: [created] } = await db.query<{ id: string }>(`INSERT INTO whatsapp_inbound_messages
      (operator_id, provider_message_id, event, fingerprint) VALUES ($1,$2,$3,$4) RETURNING id`,
    [operator.id, event.provider_message_id, json(event), fingerprint]);
    return { id: created.id, duplicate: false, outcome: null };
  }

  async photo(event: Inbound, mime: string, media: Buffer) {
    const prepared = await this.photoAttempt(event, mime, media);
    if ('outcome' in prepared) return prepared.outcome;
    // No database connection or row lock is held while storage is uploading.
    if (prepared.pending.key) await this.media.put(prepared.pending.key, mime, media);
    const accepted = await this.photoAttempt(event, mime, media, prepared.pending);
    if ('outcome' in accepted) return accepted.outcome;
    throw new ConflictException('Upload belum dapat ditautkan; ulangi pengiriman.');
  }

  private async photoAttempt(event: Inbound, mime: string, media: Buffer, prepared?: PhotoPreparation): Promise<PhotoAttempt> {
    const sha = digest(media);
    const command = event.caption?.trim() ?? '';
    const reference = /^REVISI\s+(.+)$/i.exec(command)?.[1];
    const retake = /^FOTO ULANG\s+(\S+)\s+(\S+)$/i.exec(command);
    if (/^FOTO ULANG\b/i.test(command) && !retake) throw new BadRequestException('Rujukan foto ulang tidak valid');
    const requested = retake ? requireUuid(retake[1]) : reference ? requireUuid(reference) : null;
    const retakeRevision = retake ? requireUuid(retake[2]) : null;
    const explicitNew = /^BARU$/i.test(command);
    return this.db.transaction(async (db) => {
      const operator = await this.operator(db, event);
      if (prepared && prepared.factoryId !== operator.factory_id) throw new ConflictException('Pabrik operator berubah; ulangi pengiriman.');
      const fingerprint = digest(json([event.chat_id, event.provider_timestamp, event.quoted_message_id ?? null, command, mime, sha]));
      const inbound = await this.inbound(db, operator, event, fingerprint, !!prepared);
      if (inbound.duplicate) return { outcome: { ...inbound.outcome, duplicate: true } };

      const { rows: quotes } = await db.query<{ document_id: string }>(`SELECT DISTINCT s.document_id FROM (${quotedSubmission}) s
        JOIN source_documents d ON d.id=s.document_id WHERE d.factory_id=$3`,
      [event.quoted_message_id ?? null, event.chat_id, operator.factory_id]);
      if (quotes.length > 1) throw new ConflictException('DOCUMENT_REFERENCE_REQUIRED');
      const [quoted] = quotes;
      if ((quoted && requested && quoted.document_id !== requested) || (explicitNew && (quoted || requested))) {
        throw new ConflictException('DOCUMENT_REFERENCE_CONFLICT');
      }
      if (event.quoted_message_id && !quoted && !requested && !explicitNew) throw new ConflictException('DOCUMENT_REFERENCE_REQUIRED');
      const target = requested ?? quoted?.document_id;
      if (!explicitNew && !retakeRevision) {
        const { rows: [prior] } = await db.query(`SELECT m.outcome FROM media_assets a
          JOIN document_submissions s ON s.media_asset_id=a.id JOIN whatsapp_inbound_messages m ON m.id=s.inbound_message_id
          WHERE a.factory_id=$1 AND a.sha256=$2 AND m.operator_id=$3 AND m.event->>'chat_id'=$4
            AND ($5::uuid IS NULL OR s.document_id=$5)
          ORDER BY m.received_at DESC,m.id LIMIT 1`, [operator.factory_id, sha, operator.id, event.chat_id, target ?? null]);
        if (prior?.outcome) {
          // The final transaction records the new provider message as an alias.
          if (!prepared) return { pending: { factoryId: operator.factory_id, key: null } };
          const outcome = { ...prior.outcome, duplicate: true };
          await db.query('UPDATE whatsapp_inbound_messages SET outcome=$2 WHERE id=$1', [inbound.id, json(outcome)]);
          return { outcome };
        }
      }
      let docId: string | undefined;
      let previous: Revision | undefined;
      let submissionExplicitNew = explicitNew;
      if (target) {
        const { rows: [document] } = await db.query(`SELECT * FROM source_documents WHERE id=$1 AND factory_id=$2 FOR UPDATE`,
          [target, operator.factory_id]);
        if (!document) throw new NotFoundException('Dokumen tidak ditemukan');
        if (prepared?.key && (prepared.documentId !== document.id || prepared.revisionId !== document.current_revision_id)) {
          throw new ConflictException('Revisi dokumen berubah selama upload; ulangi pengiriman.');
        }
        docId = document.id;
        const result = await db.query<Revision>('SELECT * FROM document_revisions WHERE id=$1', [document.current_revision_id]);
        previous = result.rows[0];
        if (retakeRevision && (previous?.id !== retakeRevision || !canRetake(previous))) {
          throw new ConflictException('STALE_OR_UNAVAILABLE_RETAKE');
        }
        // A verified quote in the same factory conversation supports an explicit shift handoff.
        const { rows: [source] } = await db.query<{ explicit_new: boolean; provider_timestamp: string }>(`SELECT s.explicit_new,
          m.event->>'provider_timestamp' AS provider_timestamp FROM document_submissions s
          JOIN whatsapp_inbound_messages m ON m.id=s.inbound_message_id
          WHERE s.id=$1 AND m.event->>'chat_id'=$2 AND (m.operator_id=$3 OR $4::boolean)`,
        [previous?.submission_id, event.chat_id, operator.id, !!quoted && !retakeRevision]);
        if (!source) throw new NotFoundException('Rujukan nota tidak tersedia pada percakapan ini');
        if (Date.parse(event.provider_timestamp) < Date.parse(source.provider_timestamp)) {
          throw new ConflictException('STALE_PHOTO');
        }
        if (retakeRevision) submissionExplicitNew = source.explicit_new;
        else {
          if (document.document_type !== 'PRODUCTION_NOTE') throw new ConflictException('Hanya nota produksi mendukung foto revisi');
          if (!previous?.extraction || previous.issues.some(({ code }) => code === 'DOCUMENT_REFERENCE_REQUIRED') ||
              ['QUEUED', 'PROCESSING'].includes(previous.processing_status)) throw new ConflictException('Revisi sebelumnya belum siap');
        }
      }
      const key = digest(json([operator.factory_id, event.provider_message_id, sha]));
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['sobatnira:media:' + key]);
      if (!prepared) {
        // A durable manifest survives upload failures, crashes and ambiguous COMMITs.
        // It is not an accepted message and never queues OCR by itself.
        await db.query(`INSERT INTO media_uploads (object_key,factory_id,mime_type,size_bytes,sha256)
          VALUES ($1,$2,$3,$4,$5) ON CONFLICT (object_key)
          DO UPDATE SET last_attempt_at=clock_timestamp()`, [key, operator.factory_id, mime, media.length, sha]);
        return { pending: { factoryId: operator.factory_id, key, documentId: docId, revisionId: previous?.id } };
      }
      if (prepared.key !== key) throw new ConflictException('Foto berubah; ulangi pengiriman.');
      await assignMissingCodes(db, operator.factory_id);
      if (prepared.documentId !== docId) throw new ConflictException('Rujukan dokumen berubah selama upload; ulangi pengiriman.');
      if (!docId) {
        const { rows: [document] } = await db.query(`INSERT INTO source_documents (factory_id) VALUES ($1) RETURNING id`, [operator.factory_id]);
        docId = document.id;
      }
      const { rows: [asset] } = await db.query(`INSERT INTO media_assets (factory_id, object_key, mime_type, size_bytes, sha256)
        VALUES ($1,$2,$3,$4,$5) RETURNING id`, [operator.factory_id, key, mime, media.length, sha]);
      await db.query(`UPDATE media_uploads SET attached_asset_id=$2,attached_at=clock_timestamp()
        WHERE object_key=$1`, [key, asset.id]);
      const { rows: [submission] } = await db.query(`INSERT INTO document_submissions (document_id, inbound_message_id, media_asset_id, explicit_new)
        VALUES ($1,$2,$3,$4) RETURNING id`, [docId, inbound.id, asset.id, submissionExplicitNew]);
      const { rows: [revision] } = await db.query<Revision>(`INSERT INTO document_revisions
        (document_id, submission_id, parent_revision_id, version) VALUES ($1,$2,$3,$4) RETURNING *`,
      [docId, submission.id, previous?.id ?? null, (previous?.version ?? 0) + 1]);
      await db.query('UPDATE source_documents SET current_revision_id=$2 WHERE id=$1', [docId, revision.id]);
      if (previous) await closeClarifications(db, previous.id);
      await db.query(`UPDATE admin_review_tasks SET status='SUPERSEDED' WHERE document_id=$1
        AND status IN ('PENDING_VALIDATION','MANUAL_REVIEW_REQUIRED')`, [docId]);
      await db.query('INSERT INTO document_jobs (revision_id) VALUES ($1)', [revision.id]);
      await audit(db, revision, retakeRevision ? 'PHOTO_RETAKE_QUEUED' : 'PHOTO_QUEUED', operator.id);
      const outcome = { accepted: true, inbound_message_id: inbound.id, submission_id: submission.id, document_id: docId,
        revision_id: revision.id, processing_status: 'QUEUED', duplicate: false };
      const { rows: [recorded] } = await db.query(`UPDATE whatsapp_inbound_messages
        SET outcome=$2::jsonb || jsonb_build_object('recorded_at', clock_timestamp()) WHERE id=$1 RETURNING outcome`,
      [inbound.id, json(outcome)]);
      return { outcome: recorded.outcome };
    });
  }

  async status(phone: string, documentId: string, revisionId: string) {
    const { rows: [revision] } = await this.db.query<Revision & { factory_id: string; follow_up: unknown;
      review_status: string | null; failed_notice: boolean; unknown_notice: boolean;
      sent_questions: (string | null)[]; previous_extraction: Note | null;
      photo_recorded_at: string | null; operator_id: string; chat_id: string; document_type: DocumentType;
      selected_document_type: string | null }>(`SELECT r.*,o.id AS operator_id,m.event->>'chat_id' AS chat_id,
      d.document_type,${operatorTypeHint('r')} AS selected_document_type,
      CASE WHEN m.outcome->>'revision_id'=r.id::text THEN m.outcome->>'recorded_at' END AS photo_recorded_at,
      (SELECT t.status FROM admin_review_tasks t WHERE t.revision_id=r.id ORDER BY t.created_at DESC,t.id LIMIT 1) AS review_status,
      EXISTS(SELECT 1 FROM whatsapp_notices n WHERE n.revision_id=r.id AND n.status='FAILED') AS failed_notice,
      EXISTS(SELECT 1 FROM whatsapp_notices n WHERE n.revision_id=r.id AND n.status='UNKNOWN_DELIVERY') AS unknown_notice,
      ARRAY(SELECT n.question_id FROM whatsapp_notices n WHERE n.revision_id=r.id AND n.status='SENT') AS sent_questions,
      (SELECT p.extraction FROM document_revisions p WHERE p.id=r.parent_revision_id AND p.submission_id=r.submission_id) AS previous_extraction,
      d.factory_id,(SELECT e.details FROM audit_events e WHERE e.revision_id=r.id AND e.action='OPERATOR_FOLLOW_UP_REQUESTED' LIMIT 1) AS follow_up
      FROM source_documents d JOIN document_revisions r ON r.id=d.current_revision_id
      JOIN document_revisions requested ON requested.id=$3 AND requested.document_id=d.id AND requested.submission_id=r.submission_id
      JOIN operator_contacts o ON o.factory_id=d.factory_id
      JOIN document_submissions s ON s.id=r.submission_id JOIN whatsapp_inbound_messages m ON m.id=s.inbound_message_id
      WHERE o.phone_e164=$1 AND o.active AND d.id=$2 AND m.operator_id=o.id AND ${ACTIVE_OPERATOR_FACTORY_SQL}`,
    [phone, documentId, revisionId]);
    if (!revision) throw new NotFoundException('Revisi aktif tidak ditemukan');
    const { factory_id, review_status, previous_extraction, failed_notice, unknown_notice, sent_questions, operator_id, chat_id,
      document_type, selected_document_type, ...stored } = revision;
    const pending = revision.operator_status === 'PENDING' && revision.extraction;
    const checks = pending ? operatorChecks(pending, revision.issues, revision.submission_id) : null;
    const can_confirm = checks !== null && !checks.documentBlocked && checks.questions.size === 0;
    const path = checks && !checks.documentBlocked ? checks.questions.keys().next().value : undefined;
    const question = path && pending ? await this.pendingQuestion(revision, pending, path) : null;
    const { extraction, issues } = revision;
    const updatedPaths = new Set(issues.filter(issue => ['REVISION_FIELD_CHANGED','REVISION_FIELD_ADDED'].includes(issue.code))
      .flatMap(issue => issue.field_path ? [issue.field_path] : []));
    if (previous_extraction) {
      const before = new Map(fields(previous_extraction));
      for (const [path, field] of fields(extraction)) {
        if (field.source === 'OPERATOR_CORRECTION' && field.normalized_value !== before.get(path)?.normalized_value) {
          updatedPaths.add(path);
        }
      }
    }
    const result = { ...stored, review_status, can_confirm, question_count: checks?.questions.size ?? 0,
      document_type_selection_allowed: canSelectType(revision, document_type, selected_document_type, review_status),
      workflow_status: workflowStatus(revision, review_status, can_confirm, revision.follow_up),
      pending_question: describeQuestion(question, extraction, issues), changed_fields: [...updatedPaths],
      notice_retry_available: !unknown_notice &&
        (failed_notice || Boolean(question && sent_questions.length && !sent_questions.includes(question.id))),
      photo_retake_allowed: !['VALIDATED','PENDING_VALIDATION'].includes(review_status ?? '') && canRetake(revision),
      kloter: await findKloter(this.db, documentId),
      kloter_links: await kloterLinks(this.db, factory_id, documentId, extraction),
      booked_lots: review_status === 'VALIDATED' ? await this.bookedLots(documentId) : [] };
    if (!revision.issues.some(({ code }) => code === 'DOCUMENT_REFERENCE_REQUIRED')) return result;
    return { ...result, candidate_documents: await sameKloterDrafts(this.db, factory_id, documentId, extraction) };
  }

  // Marked photo for the WhatsApp summary; null when the revision has nothing to mark for this view.
  async preview(phone: string, documentId: string, revisionId: string, view: PreviewView): Promise<Buffer | null> {
    const revision = await this.status(phone, documentId, revisionId) as unknown as { id: string; submission_id: string;
      parent_revision_id: string | null; extraction: Note | null; pending_question: { field_path?: string } | null };
    // The text the bridge sends belongs to revisionId; a newer revision would point the zoom at another question.
    if (revision.id !== revisionId || !revision.extraction) return null;
    if (view === 'overview' && revision.parent_revision_id) {
      // An answer to a question re-reads the same photo: the operator already saw the whole page.
      const { rows: [shown] } = await this.db.query(`SELECT 1 AS shown FROM document_revisions
        WHERE id=$1 AND submission_id=$2 AND extraction IS NOT NULL`, [revision.parent_revision_id, revision.submission_id]);
      if (shown) return null;
    }
    const { rows: [asset] } = await this.db.query<{ id: string; object_key: string; mime_type: string; size_bytes: string; sha256: string }>(
      `SELECT a.id,a.object_key,a.mime_type,a.size_bytes,a.sha256 FROM document_submissions s
        JOIN media_assets a ON a.id=s.media_asset_id WHERE s.id=$1`, [revision.submission_id]);
    if (!asset) return null;
    const boxes = previewBoxes(revision.extraction, asset.id, view, revision.pending_question?.field_path);
    if (!boxes.length) return null;
    return renderPreview(await this.media.verifiedRead(asset.object_key, asset), boxes, view);
  }

  private async bookedLots(documentId: string) {
    const { rows } = await this.db.query<{ code: string }>(`SELECT COALESCE(l.display_code,'') AS code
      FROM sobatnira.intake_records i JOIN sobatnira.lots l ON l.id=i.lot_id WHERE i.ocr_document_id=$1
      UNION SELECT COALESCE(l.display_code,'') FROM sobatnira.milling_records m JOIN sobatnira.lots l ON l.id=m.lot_id
      WHERE m.ocr_document_id=$1 ORDER BY 1`, [documentId]);
    return rows.map(({ code }) => code).filter(Boolean);
  }

  // Drafts this operator sent in this chat that still wait for an answer or KIRIM.
  async openDrafts(phone: string, chat: string) {
    const { rows } = await this.db.query(`SELECT d.id AS document_id,r.id AS revision_id,d.document_type,r.processing_status,
        m.received_at,n.question_id,n.id IS NOT NULL AS summary_sent,
        r.issues @> '[{"code":"DOCUMENT_REFERENCE_REQUIRED"}]'::jsonb AS needs_choice
      FROM operator_contacts o JOIN whatsapp_inbound_messages m ON m.operator_id=o.id
      JOIN document_submissions s ON s.inbound_message_id=m.id
      JOIN source_documents d ON d.id=s.document_id AND d.factory_id=o.factory_id
      JOIN document_revisions r ON r.id=d.current_revision_id AND r.submission_id=s.id
      LEFT JOIN LATERAL (SELECT n.id,n.question_id FROM whatsapp_notices n WHERE n.revision_id=r.id AND n.status='SENT'
        AND n.kind IN ('OCR_RESULT','ADMIN_RETURNED') ORDER BY n.id LIMIT 1) n ON true
      WHERE o.phone_e164=$1 AND o.active AND m.event->>'chat_id'=$2 AND ${ACTIVE_OPERATOR_FACTORY_SQL}
        AND (r.operator_status='PENDING' OR r.processing_status IN ('QUEUED','PROCESSING')
          OR r.issues @> '[{"code":"DOCUMENT_REFERENCE_REQUIRED"}]'::jsonb)
        AND NOT EXISTS (SELECT 1 FROM admin_review_tasks t WHERE t.revision_id=r.id)
        AND m.received_at>now()-interval '14 days'
      ORDER BY m.received_at DESC,m.id LIMIT 10`, [phone, chat]);
    return { items: rows };
  }

  private async pendingQuestion(revision: Revision, note: Note, path: string): Promise<Question | null> {
    const query = `SELECT id,field_path,issue_code FROM clarification_requests
      WHERE revision_id=$1 AND field_path=$2 AND status='OPEN'`;
    const args = [revision.id, path];
    const { rows: [found] } = await this.db.query<Question>(query, args);
    if (found) return found;
    // Existing drafts may predate required-field questions. Backfill only while they are still active.
    return this.db.transaction(async (db) => {
      const active = await db.query(`SELECT d.id FROM source_documents d JOIN document_revisions r ON r.id=d.current_revision_id
        WHERE d.id=$1 AND r.id=$2 AND r.operator_status='PENDING' FOR UPDATE OF d`, [revision.document_id, revision.id]);
      if (!active.rowCount) return null;
      await openClarifications(db, revision.id, note, withOutputIssues(note, revision.issues, revision.submission_id));
      return (await db.query<Question>(query, args)).rows[0] ?? null;
    });
  }

  async quotedContext(phone: string, chat: string, quotedMessageId: string) {
    const { rows: [reference] } = await this.db.query<{ document_id: string; revision_id: string }>(`SELECT s.document_id,r.id AS revision_id
      FROM (${quotedSubmission}) s JOIN whatsapp_inbound_messages m ON m.id=s.inbound_message_id
      JOIN operator_contacts o ON o.id=m.operator_id AND o.active JOIN source_documents d ON d.id=s.document_id AND d.factory_id=o.factory_id
      JOIN document_revisions r ON r.id=d.current_revision_id
      JOIN document_submissions active ON active.id=r.submission_id
      JOIN whatsapp_inbound_messages original ON original.id=active.inbound_message_id
      WHERE o.phone_e164=$3 AND original.operator_id=o.id AND original.event->>'chat_id'=$2
        AND ${ACTIVE_OPERATOR_FACTORY_SQL}`, [quotedMessageId, chat, phone]);
    if (!reference) throw new NotFoundException('Rujukan foto tidak tersedia pada percakapan ini');
    return reference;
  }

  async quotedActionContext(phone: string, chat: string, quotedMessageId: string) {
    const { rows: [reference] } = await this.db.query<{ document_id: string; revision_id: string; question_id: string | null }>(`SELECT d.id AS document_id,r.id AS revision_id,n.question_id
      FROM whatsapp_notices n JOIN document_revisions r ON r.id=n.revision_id
      JOIN source_documents d ON d.id=r.document_id AND d.current_revision_id=r.id
      JOIN document_submissions s ON s.id=r.submission_id JOIN whatsapp_inbound_messages m ON m.id=s.inbound_message_id
      JOIN operator_contacts o ON o.id=m.operator_id AND o.active AND o.factory_id=d.factory_id
      WHERE n.provider_message_id=$1 AND n.status='SENT' AND m.event->>'chat_id'=$2 AND o.phone_e164=$3
        AND ${ACTIVE_OPERATOR_FACTORY_SQL}`,
    [quotedMessageId, chat, phone]);
    if (!reference) throw new NotFoundException('Ringkasan aktif tidak ditemukan pada percakapan ini');
    return reference;
  }

  async latestContext(phone: string, chat: string) {
    const { rows: [reference] } = await this.db.query<{ document_id: string; revision_id: string }>(`SELECT d.id AS document_id,r.id AS revision_id
      FROM operator_contacts o JOIN whatsapp_inbound_messages m ON m.operator_id=o.id
      JOIN document_submissions s ON s.inbound_message_id=m.id JOIN source_documents d ON d.id=s.document_id AND d.factory_id=o.factory_id
      JOIN document_revisions r ON r.id=d.current_revision_id AND r.submission_id=s.id
      WHERE o.phone_e164=$1 AND o.active AND m.event->>'chat_id'=$2 AND ${ACTIVE_OPERATOR_FACTORY_SQL}
      ORDER BY m.received_at DESC,m.id LIMIT 1`, [phone, chat]);
    if (!reference) throw new NotFoundException('Belum ada nota pada percakapan ini');
    return reference;
  }

  async reply(event: Inbound, action: Action) {
    if (!action || !['CONFIRM', 'CORRECT', 'ANSWER', 'RETRY_OCR', 'SELECT_DOCUMENT_TYPE', 'MARK_NEW'].includes(action.action) || !UUID.test(action.document_id) || !UUID.test(action.revision_id) ||
        (action.action === 'CORRECT' && typeof action.field_path !== 'string') ||
        (action.action === 'SELECT_DOCUMENT_TYPE' && action.value !== 'TRUCK_ARRIVAL_NOTE' && action.value !== 'PRODUCTION_NOTE') ||
        (action.action === 'ANSWER' && (!action.question_id || !UUID.test(action.question_id)))) throw new BadRequestException('Aksi operator tidak valid');
    return this.db.transaction(async (db) => {
      const operator = await this.operator(db, event);
      const fingerprint = digest(json([event.chat_id, event.provider_timestamp, event.quoted_message_id ?? null,
        event.caption ?? null, action.action, action.document_id, action.revision_id, action.field_path, action.value,
        ...(action.action === 'ANSWER' ? [action.question_id] : [])]));
      const inbound = await this.inbound(db, operator, event, fingerprint);
      if (inbound.duplicate) return { ...inbound.outcome, duplicate: true };
      const { rows: [doc] } = await db.query(`SELECT id,current_revision_id,document_type FROM source_documents WHERE id=$1 AND factory_id=$2 FOR UPDATE`,
        [action.document_id, operator.factory_id]);
      if (!doc) throw new NotFoundException('Dokumen tidak ditemukan');
      if (doc.current_revision_id !== action.revision_id) throw new ConflictException('STALE_REVISION');
      const { rows: [base] } = await db.query<Revision>(`SELECT r.* FROM document_revisions r
        JOIN document_submissions s ON s.id=r.submission_id JOIN whatsapp_inbound_messages m ON m.id=s.inbound_message_id
        WHERE r.id=$1 AND m.operator_id=$2 AND m.event->>'chat_id'=$3`, [action.revision_id, operator.id, event.chat_id]);
      if (!base) throw new NotFoundException('Revisi operator tidak ditemukan');
      const selectingType = action.action === 'SELECT_DOCUMENT_TYPE';
      if (selectingType || action.action === 'RETRY_OCR') {
        if (selectingType) {
          const { rows: [context] } = await db.query<{ hint: string | null; review_status: string | null }>(`SELECT
            ${operatorTypeHint('r')} AS hint,
            (SELECT t.status FROM admin_review_tasks t WHERE t.revision_id=r.id ORDER BY t.created_at DESC,t.id LIMIT 1) AS review_status
            FROM document_revisions r WHERE r.id=$1 AND EXISTS (SELECT 1 FROM whatsapp_notices n
              WHERE n.revision_id=r.id AND n.status='SENT' AND n.provider_message_id=$2)`, [base.id, event.quoted_message_id]);
          if (!context || !canSelectType(base, doc.document_type, context.hint, context.review_status)) {
            throw new ConflictException('OPERATOR_DOCUMENT_TYPE_UNAVAILABLE');
          }
        } else if (base.processing_status !== 'FAILED_FINAL' || base.extraction) {
          throw new ConflictException('OCR_RETRY_UNAVAILABLE');
        }
        const { rows: [revision] } = await db.query<Revision>(`INSERT INTO document_revisions
          (document_id,submission_id,parent_revision_id,version) VALUES ($1,$2,$3,$4) RETURNING *`,
        [base.document_id, base.submission_id, base.id, base.version + 1]);
        await db.query('UPDATE source_documents SET current_revision_id=$2 WHERE id=$1', [doc.id, revision.id]);
        await db.query("UPDATE admin_review_tasks SET status='SUPERSEDED' WHERE revision_id=$1 AND status='MANUAL_REVIEW_REQUIRED'", [base.id]);
        await db.query('INSERT INTO document_jobs (revision_id) VALUES ($1)', [revision.id]);
        await audit(db, revision, selectingType ? 'OPERATOR_DOCUMENT_TYPE_SELECTED' : 'OCR_RETRY_QUEUED', operator.id,
          { inbound_message_id: inbound.id, ...(selectingType ? { document_type: action.value } : {}) });
        const outcome = { document_id: doc.id, revision_id: revision.id, processing_status: 'QUEUED' };
        await db.query('UPDATE whatsapp_inbound_messages SET outcome=$2 WHERE id=$1', [inbound.id, json(outcome)]);
        return { ...outcome, duplicate: false };
      }
      if (!base.extraction) {
        throw new ConflictException('Revisi memerlukan tinjauan dokumen');
      }
      if (action.action === 'MARK_NEW') {
        // The operator says the photo is a separate sheet: keep its reading and give its rows their own batch IDs.
        if (!base.issues.some(({ code }) => code === 'DOCUMENT_REFERENCE_REQUIRED') || base.operator_status === 'CONFIRMED') {
          throw new ConflictException('MARK_NEW_UNAVAILABLE');
        }
        const note = structuredClone(base.extraction);
        initializeProductionBatchIds(note);
        const revision = await editRevision(db, { ...base, issues: base.issues.filter(({ code }) =>
          code !== 'DOCUMENT_REFERENCE_REQUIRED') }, note, '', 'OPERATOR');
        await audit(db, revision, 'OPERATOR_MARKED_NEW', operator.id, { inbound_message_id: inbound.id });
        await enqueueNotice(db, revision.id, 'OCR_RESULT');
        const outcome = { document_id: doc.id, revision_id: revision.id, operator_status: revision.operator_status };
        await db.query('UPDATE whatsapp_inbound_messages SET outcome=$2 WHERE id=$1', [inbound.id, json(outcome)]);
        return { ...outcome, duplicate: false };
      }
      const checks = operatorChecks(base.extraction, base.issues, base.submission_id);
      if (checks.documentBlocked) throw new ConflictException('OPERATOR_DOCUMENT_BLOCKED');
      let outcome;
      if (action.action !== 'CONFIRM') {
        if (base.operator_status !== 'PENDING') throw new ConflictException('Revisi operator sudah ditutup');
        let question: Question | undefined;
        if (action.action === 'ANSWER') {
          const pending = await db.query<Question>(`SELECT id,field_path,issue_code FROM clarification_requests
            WHERE id=$1 AND revision_id=$2 AND status='OPEN' FOR UPDATE`, [action.question_id, base.id]);
          question = pending.rows[0];
          if (!question || question.field_path !== checks.questions.keys().next().value) throw new ConflictException('STALE_QUESTION');
        }
        const path = question?.field_path ?? action.field_path!;
        const value = path.endsWith('.cane_label') ? await officialCode(db, operator.factory_id, action.value) : action.value;
        const corrected = correctField(base.extraction, path, value, 'OPERATOR_CORRECTION', base.submission_id);
        if (operatorChecks(corrected, base.issues.filter(issue => issue.field_path !== path), base.submission_id).questions.has(path)) {
          throw new BadRequestException('OPERATOR_ANSWER_INVALID');
        }
        const revision = await editRevision(db, base, corrected, path, 'OPERATOR');
        if (question) await db.query(`UPDATE clarification_requests SET status='ANSWERED',answered_at=now(),answer_message_id=$2,
          resolved_by=$3,result_revision_id=$4 WHERE id=$1`, [question.id, inbound.id, operator.id, revision.id]);
        await audit(db, revision, question ? 'CLARIFICATION_ANSWERED' : 'OPERATOR_CORRECTED', operator.id,
          { field_path: path, inbound_message_id: inbound.id, question_id: question?.id });
        await enqueueNotice(db, revision.id, 'OCR_RESULT');
        outcome = { document_id: doc.id, revision_id: revision.id, operator_status: revision.operator_status };
      } else {
        if (base.operator_status !== 'PENDING') throw new ConflictException('Revisi operator sudah ditutup');
        if (checks.questions.size) throw new ConflictException('OPERATOR_CLARIFICATION_REQUIRED');
        await db.query(`INSERT INTO operator_confirmations (revision_id, operator_id, inbound_message_id) VALUES ($1,$2,$3)`,
          [base.id, operator.id, inbound.id]);
        if (base.extraction.document_type === 'TRUCK_ARRIVAL_NOTE') {
          const header = base.extraction.header as Record<string, Field>;
          await assignKloterCode(db, { documentId: doc.id, factoryId: operator.factory_id, operatorId: operator.id,
            supplier: String(header.supplier_name.normalized_value), receiptDate: String(header.arrival_date.normalized_value),
            confirmedAt: new Date(event.provider_timestamp) });
        }
        // KIRIM after the full summary verifies its clear GRADE/HASIL cells; the values themselves are unchanged.
        const verified = structuredClone(base.extraction);
        const issues = joinSections(verified, base.issues);
        const outputConfirmed = confirmReadOutput(verified, base.submission_id);
        await db.query(`UPDATE document_revisions SET operator_status='CONFIRMED',extraction=$2,issues=$3 WHERE id=$1`,
          [base.id, json(verified), json(withOutputIssues(verified, issues, base.submission_id))]);
        await closeClarifications(db, base.id);
        const { rows: [task] } = await db.query(`INSERT INTO admin_review_tasks (document_id, revision_id) VALUES ($1,$2) RETURNING id`,
          [doc.id, base.id]);
        await db.query(`INSERT INTO admin_review_notifications (task_id,user_id)
          SELECT $1,user_id FROM review_memberships WHERE factory_id=$2 AND active AND role='ADMIN'`, [task.id, operator.factory_id]);
        await enqueueReviewPush(db, task.id, operator.factory_id);
        await noteReported(db, { factoryId: operator.factory_id, documentId: doc.id, taskId: task.id, note: verified, unapproved: true,
          at: new Date(event.provider_timestamp) });
        await audit(db, base, 'OPERATOR_CONFIRMED', operator.id, outputConfirmed.length ? { output_confirmed: outputConfirmed } : {});
        outcome = { document_id: doc.id, revision_id: base.id, task_id: task.id, operator_status: 'CONFIRMED' };
      }
      await db.query('UPDATE whatsapp_inbound_messages SET outcome=$2 WHERE id=$1', [inbound.id, json(outcome)]);
      return { ...outcome, duplicate: false };
    });
  }
}
