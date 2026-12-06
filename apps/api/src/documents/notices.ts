import { BadRequestException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PoolClient } from 'pg';
import { requireUuid } from './contracts';
import { Database } from './database';
import { ACTIVE_OPERATOR_FACTORY_SQL } from './production-access';

export async function enqueueNotice(db: PoolClient, revisionId: string, kind: 'OCR_RESULT' | 'ADMIN_RETURNED' | 'ADMIN_VALIDATED') {
  await db.query(`INSERT INTO whatsapp_notices (revision_id,kind) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [revisionId, kind]);
}

@Injectable()
export class Notices {
  constructor(private readonly db: Database) {}

  async retry(phone: string, chat: string, document: string, revision: string, question: string | null) {
    const result = await this.db.query(`WITH retryable AS (
      SELECT n.id FROM whatsapp_notices n JOIN document_revisions r ON r.id=n.revision_id
      JOIN source_documents d ON d.id=r.document_id AND d.current_revision_id=r.id
      JOIN document_submissions s ON s.id=r.submission_id JOIN whatsapp_inbound_messages m ON m.id=s.inbound_message_id
      JOIN operator_contacts o ON o.id=m.operator_id AND o.factory_id=d.factory_id
      WHERE d.id=$1 AND r.id=$2 AND o.phone_e164=$3 AND o.active AND m.event->>'chat_id'=$4
        AND (n.status='FAILED' OR (n.status='SENT' AND n.question_id IS DISTINCT FROM $5::uuid
          AND EXISTS(SELECT 1 FROM clarification_requests q WHERE q.id=$5 AND q.revision_id=r.id AND q.status='OPEN')
          AND NOT EXISTS(SELECT 1 FROM whatsapp_notices sent WHERE sent.revision_id=r.id
            AND sent.status='SENT' AND sent.question_id=$5)))
        AND (n.kind='ADMIN_RETURNED' OR r.operator_status<>'CONFIRMED')
        AND NOT EXISTS (SELECT 1 FROM whatsapp_notices unknown
          WHERE unknown.revision_id=r.id AND unknown.status='UNKNOWN_DELIVERY')
        AND NOT EXISTS (SELECT 1 FROM admin_review_tasks t WHERE t.revision_id=r.id
          AND t.status IN ('VALIDATED','PENDING_VALIDATION'))
      ORDER BY (n.kind='ADMIN_RETURNED') DESC,n.id LIMIT 1 FOR UPDATE OF n
    ) UPDATE whatsapp_notices n SET status='QUEUED',attempts=0,available_at=now(),claim_token=NULL,lease_until=NULL,
      dispatch_claim=NULL,provider_message_id=NULL
      FROM retryable WHERE n.id=retryable.id`, [document, revision, phone, chat, question]);
    return { queued: result.rowCount === 1 };
  }

  async claim() {
    return this.db.transaction(async (db) => {
      await db.query(`UPDATE whatsapp_notices SET status='UNKNOWN_DELIVERY',
        dispatch_claim=coalesce(dispatch_claim,claim_token),claim_token=NULL,lease_until=NULL
        WHERE status='SENDING' AND lease_until<=clock_timestamp() AND (dispatch_claim IS NOT NULL OR dispatch_protocol=1)`);
      await db.query(`UPDATE whatsapp_notices n SET status='FAILED',claim_token=NULL,lease_until=NULL
        WHERE n.status='SENDING' AND n.lease_until<=clock_timestamp() AND n.attempts>=5`);
      const { rows: [notice] } = await db.query(`WITH pick AS (
        SELECT n.id,d.id AS document_id,o.phone_e164,m.provider_message_id AS reply_to_id,
          d.current_revision_id=n.revision_id AND o.active AND ${ACTIVE_OPERATOR_FACTORY_SQL} AS eligible
        FROM whatsapp_notices n JOIN document_revisions r ON r.id=n.revision_id JOIN source_documents d ON d.id=r.document_id
        JOIN document_submissions s ON s.id=r.submission_id JOIN whatsapp_inbound_messages m ON m.id=s.inbound_message_id
        JOIN operator_contacts o ON o.id=m.operator_id AND o.factory_id=d.factory_id
        WHERE n.attempts<5 AND ((n.status='QUEUED' AND n.available_at<=clock_timestamp()) OR
          (n.status='SENDING' AND n.lease_until<=clock_timestamp() AND n.dispatch_protocol=2 AND n.dispatch_claim IS NULL))
        ORDER BY n.available_at,n.id LIMIT 1 FOR UPDATE OF n SKIP LOCKED
      ) UPDATE whatsapp_notices n SET status=CASE WHEN pick.eligible THEN 'SENDING' ELSE 'CANCELLED' END,
        attempts=n.attempts+1,claim_token=CASE WHEN pick.eligible THEN $1::uuid END,
        dispatch_claim=NULL,dispatch_protocol=2,
        lease_until=CASE WHEN pick.eligible THEN clock_timestamp()+interval '45 seconds' END FROM pick WHERE n.id=pick.id
      RETURNING n.id,n.revision_id,n.claim_token,n.kind,n.attempts,pick.document_id,pick.phone_e164,pick.reply_to_id,pick.eligible`,
      [randomUUID()]);
      if (!notice?.eligible) return { notice: null };
      const { eligible, ...result } = notice;
      return { notice: {...result, dispatch_v2:true} };
    });
  }

  async begin(id:string,claim:string) {
    const {rowCount}=await this.db.query(`UPDATE whatsapp_notices n SET dispatch_claim=$2
      FROM document_revisions r JOIN source_documents d ON d.current_revision_id=r.id AND d.id=r.document_id
      JOIN document_submissions s ON s.id=r.submission_id JOIN whatsapp_inbound_messages m ON m.id=s.inbound_message_id
      JOIN operator_contacts o ON o.id=m.operator_id AND o.factory_id=d.factory_id
      WHERE n.id=$1 AND n.claim_token=$2 AND n.status='SENDING' AND n.dispatch_claim IS NULL
        AND n.dispatch_protocol=2 AND n.lease_until>clock_timestamp() AND r.id=n.revision_id
        AND o.active AND ${ACTIVE_OPERATOR_FACTORY_SQL}`,[id,claim]);
    return {ready:rowCount===1};
  }

  async result(id: string, body: Record<string, unknown> | undefined) {
    const claim = requireUuid(body?.claim_token);
    const outcome = body?.outcome;
    const receipt = body?.provider_message_id;
    const question = outcome === 'SENT' && body?.question_id != null ? requireUuid(body.question_id) : null;
    if (typeof outcome !== 'string' || !['SENT','RETRY','CANCELLED','UNKNOWN_DELIVERY'].includes(outcome) ||
      (outcome === 'SENT' && (typeof receipt !== 'string' || !receipt.trim() || receipt.length > 255))) {
      throw new BadRequestException('Status pengiriman tidak valid');
    }
    const { rowCount } = await this.db.query(`UPDATE whatsapp_notices SET
      status=CASE WHEN $3='RETRY' THEN CASE WHEN dispatch_claim IS NOT NULL OR dispatch_protocol=1 THEN 'UNKNOWN_DELIVERY'
        WHEN attempts>=5 THEN 'FAILED' ELSE 'QUEUED' END ELSE $3 END,
      available_at=now()+power(2,attempts)*interval '1 second',claim_token=NULL,lease_until=NULL,
      dispatch_claim=CASE WHEN $3 IN ('SENT','UNKNOWN_DELIVERY') THEN $2::uuid
        WHEN $3='RETRY' THEN coalesce(dispatch_claim,CASE WHEN dispatch_protocol=1 THEN $2::uuid END) END,
      provider_message_id=$4,question_id=$5
      WHERE id=$1 AND ((claim_token=$2 AND status='SENDING' AND ($3<>'SENT' OR dispatch_claim=$2 OR dispatch_protocol=1))
          OR (dispatch_claim=$2 AND status='UNKNOWN_DELIVERY' AND $3='SENT'))
        AND ($5::uuid IS NULL OR EXISTS(SELECT 1 FROM clarification_requests q
          WHERE q.id=$5 AND q.revision_id=whatsapp_notices.revision_id))`,
    [id, claim, outcome, outcome === 'SENT' ? receipt : null, question]);
    if (rowCount===1 || outcome!=='SENT') return {acknowledged:rowCount===1};
    const duplicate=await this.db.query(`SELECT 1 FROM whatsapp_notices WHERE id=$1 AND dispatch_claim=$2
      AND status='SENT' AND provider_message_id=$3 AND question_id IS NOT DISTINCT FROM $4::uuid`,
    [id,claim,receipt,question]);
    return {acknowledged:duplicate.rowCount===1};
  }
}
