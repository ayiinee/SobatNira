import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PoolClient } from 'pg';
import { Field, fields, Note, optionalField, requireUuid, UUID } from './contracts';
import { blocksApproval } from './operator-readiness';
import { officialCode } from './sticker-match';
import { parsePage, timestamp } from '../production/production.dto';
import { Database } from './database';
import { audit, editRevision, Revision } from './intake';
import { correctField } from './revisions';
import { manualNote } from './manual-note';
import { enqueueNotice } from './notices';
import { supabaseKey } from './config';
import { PostedIntake, TruckIntake } from './truck-intake';
import { juiceSuggestions, ProductionMilling } from './production-milling';
import { ACTIVE_REVIEW_ACCESS_SQL, requireProductionAccess } from './production-access';
import { parseStockReconciliation, StockReconciliation } from './stock-reconciliation';
import { confirmHumanOutput, withOutputIssues } from './output-evidence';
import { verifiedUser } from '../auth/factory-principal';
import { assignKloterCode, findKloter } from './kloter-code';
import { noteReported } from '../whatsapp/news';
import { codeKey, kloterLinks, reviewLinks } from './kloter-links';

@Injectable()
export class Review {
  constructor(private readonly db: Database, private readonly truckIntake: TruckIntake,
    private readonly productionMilling: ProductionMilling, private readonly stockReconciliation: StockReconciliation) {}

  async lineage(user: string, factory: string, document: string, beforeVersion: number | null) {
    const { rows: [result] } = await this.db.query<{ document_id: string; document_type: string;
      current_revision_id: string | null; revisions: Array<{version: number}> }>(`SELECT d.id AS document_id,
      d.document_type,d.current_revision_id,COALESCE(history.revisions,'[]'::jsonb) AS revisions
      FROM source_documents d
      JOIN review_memberships a ON a.factory_id=d.factory_id AND a.user_id=$1
        AND a.active AND a.role='OWNER' AND ${ACTIVE_REVIEW_ACCESS_SQL}
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(to_jsonb(entry) ORDER BY entry.version DESC) AS revisions FROM (
          SELECT r.id AS revision_id,r.parent_revision_id,r.submission_id,s.media_asset_id,r.version,
            r.processing_status,r.operator_status,r.created_at,o.confirmed_at,p.approved_at,j.id AS job_id,
            j.status AS job_status,j.attempts AS attempts_count,
            (SELECT t.status FROM admin_review_tasks t WHERE t.revision_id=r.id
             ORDER BY t.created_at DESC,t.id LIMIT 1) AS review_status
          FROM document_revisions r JOIN document_submissions s ON (s.document_id,s.id)=(r.document_id,r.submission_id)
          LEFT JOIN operator_confirmations o ON o.revision_id=r.id
          LEFT JOIN document_approvals p ON (p.document_id,p.revision_id)=(r.document_id,r.id)
          LEFT JOIN document_jobs j ON j.revision_id=r.id
          WHERE r.document_id=d.id AND ($4::int IS NULL OR r.version<$4)
          ORDER BY r.version DESC LIMIT 101
        ) entry
      ) history ON true WHERE d.factory_id=$2 AND d.id=$3`, [user, factory, document, beforeVersion]);
    if (!result) throw new NotFoundException('Dokumen tidak ditemukan.');
    const revisions = result.revisions.slice(0, 100);
    return { ...result, revisions, nextBeforeVersion: result.revisions.length > 100 ? revisions[99].version : null };
  }

  // Owner read model for "Pantau Nota": current-revision review tasks received in the period.
  // Counts cover the whole period; only `items` is paged.
  async attention(user: string, factory: string, filters: { from: string; before: string; status?: string;
    issueCode?: string; documentType?: string; documentId?: string; offset: number }) {
    const { rows: [result] } = await this.db.query<{ by_status: Record<string, number>;
      by_reason: Array<{ code: string; count: number }>; matching: number; items: unknown[] }>(`WITH current AS MATERIALIZED (
      SELECT DISTINCT ON (t.revision_id) t.id AS task_id,t.document_id,t.status,t.revision_id,d.document_type,r.version,
        r.issues,r.processing_status,r.operator_status,m.received_at,o.display_name AS sender_name,s.media_asset_id
      FROM admin_review_tasks t JOIN source_documents d ON d.id=t.document_id AND d.current_revision_id=t.revision_id
      JOIN review_memberships a ON a.factory_id=d.factory_id AND a.user_id=$1 AND a.active AND a.role='OWNER'
        AND ${ACTIVE_REVIEW_ACCESS_SQL}
      JOIN document_revisions r ON r.id=t.revision_id JOIN document_submissions s ON s.id=r.submission_id
      JOIN whatsapp_inbound_messages m ON m.id=s.inbound_message_id JOIN operator_contacts o ON o.id=m.operator_id
      WHERE d.factory_id=$2 AND m.received_at>=$3 AND m.received_at<$4 AND t.status<>'SUPERSEDED'
      ORDER BY t.revision_id,t.created_at DESC,t.id
    ), matching AS (
      SELECT c.* FROM current c
      WHERE ($5::text IS NULL OR c.status=$5 OR ($5='HELD' AND c.status<>'VALIDATED'))
        AND ($6::text IS NULL OR EXISTS (SELECT 1 FROM jsonb_array_elements(c.issues) i WHERE i->>'code'=$6))
        AND ($7::text IS NULL OR c.document_type=$7) AND ($8::uuid IS NULL OR c.document_id=$8)
    )
    SELECT COALESCE((SELECT jsonb_object_agg(status,n) FROM (SELECT status,count(*)::int AS n FROM current GROUP BY status) s),
        '{}'::jsonb) AS by_status,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('code',code,'count',n) ORDER BY n DESC,code) FROM (
        SELECT i->>'code' AS code,count(DISTINCT c.revision_id)::int AS n FROM current c,jsonb_array_elements(c.issues) i
        WHERE c.status<>'VALIDATED' AND i->>'code' IS NOT NULL GROUP BY 1) reasons),'[]'::jsonb) AS by_reason,
      (SELECT count(*)::int FROM matching) AS matching,
      COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.received_at DESC,p.task_id) FROM (
        SELECT task_id,document_id,status,revision_id,document_type,version,processing_status,operator_status,
          received_at,sender_name,media_asset_id,
          (SELECT COALESCE(jsonb_agg(jsonb_build_object('code',i->>'code','severity',i->>'severity',
            'message',i->>'message','field_path',i->>'field_path')),'[]'::jsonb)
           FROM jsonb_array_elements(issues) i) AS reasons
        FROM matching ORDER BY received_at DESC,task_id LIMIT 20 OFFSET $9) p),'[]'::jsonb) AS items`,
    [user, factory, filters.from, filters.before, filters.status ?? null, filters.issueCode ?? null,
      filters.documentType ?? null, filters.documentId ?? null, filters.offset]);
    const { offset } = filters;
    return { byStatus: result.by_status, byReason: result.by_reason, matching: result.matching, items: result.items,
      nextOffset: offset + result.items.length < result.matching ? offset + 20 : null };
  }

  async user(authorization?: string) {
    if (!authorization || !/^Bearer \S{1,8192}$/.test(authorization)) throw new UnauthorizedException();
    const project = process.env.SUPABASE_URL;
    const apiKey = supabaseKey();
    if (!project || !apiKey) throw new ServiceUnavailableException('Autentikasi mobile belum dikonfigurasi');
    let response: Response;
    try {
      const url = new URL('/auth/v1/user', project);
      if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') throw new Error('HTTPS required');
      response = await fetch(url, { headers: { authorization, apikey: apiKey }, signal: AbortSignal.timeout(5_000), redirect: 'error' });
    } catch {
      throw new ServiceUnavailableException('Autentikasi mobile tidak tersedia');
    }
    if (response.status === 401 || response.status === 403) throw new UnauthorizedException();
    if (!response.ok) throw new ServiceUnavailableException('Autentikasi mobile tidak tersedia');
    const { id,aud } = await response.json();
    if (typeof id !== 'string' || !UUID.test(id) || (this.db.factoryIsolation && aud !== 'authenticated'))
      throw new UnauthorizedException();
    verifiedUser(id);
    return id;
  }

  async list(user: string, status: string, page: number, limit: number, factory?: string, revision?: string,
    filters: { documentType?: string; receivedFrom?: string; receivedBefore?: string; lotContext?: boolean } = {}) {
    if (!['PENDING_VALIDATION', 'VALIDATED', 'RETURNED_FOR_CORRECTION', 'MANUAL_REVIEW_REQUIRED'].includes(status) ||
        !Number.isSafeInteger(page) || page < 1 || page > 10000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      throw new BadRequestException('Filter antrean tidak valid');
    }
    const { documentType, receivedFrom, receivedBefore } = filters;
    if (documentType !== undefined && !['TRUCK_ARRIVAL_NOTE', 'PRODUCTION_NOTE', 'UNKNOWN'].includes(documentType)) {
      throw new BadRequestException('Jenis nota tidak valid');
    }
    const from = receivedFrom === undefined ? null : timestamp(receivedFrom, 'received_from');
    const before = receivedBefore === undefined ? null : timestamp(receivedBefore, 'received_before');
    if (from && before && from >= before) throw new BadRequestException('Rentang penerimaan tidak valid');
    const { rows } = await this.db.query(`WITH page AS MATERIALIZED (
      SELECT t.id,t.document_id,t.status,t.revision_id,t.created_at,d.document_type,d.factory_id
      FROM admin_review_tasks t JOIN source_documents d ON d.id=t.document_id
      JOIN review_memberships a ON a.factory_id=d.factory_id AND a.user_id=$1 AND a.active AND ${ACTIVE_REVIEW_ACCESS_SQL}
      WHERE t.status=$2 AND ($5::uuid IS NULL OR d.factory_id=$5) AND ($6::uuid IS NULL OR t.revision_id=$6)
        AND ($7::text IS NULL OR d.document_type=$7)
        AND (NOT $10::boolean OR t.revision_id=d.current_revision_id OR
          (t.status='RETURNED_FOR_CORRECTION' AND NOT EXISTS (
            SELECT 1 FROM admin_review_tasks newer
            JOIN document_revisions nr ON nr.id=newer.revision_id
            JOIN document_revisions tr ON tr.id=t.revision_id
            WHERE newer.document_id=t.document_id AND nr.version>tr.version
              AND newer.status<>'SUPERSEDED'
          )))
        AND (($8::timestamptz IS NULL AND $9::timestamptz IS NULL) OR EXISTS (
          SELECT 1 FROM document_revisions rf JOIN document_submissions sf ON sf.id=rf.submission_id
          JOIN whatsapp_inbound_messages mf ON mf.id=sf.inbound_message_id
          WHERE rf.id=t.revision_id AND ($8::timestamptz IS NULL OR mf.received_at >= $8)
            AND ($9::timestamptz IS NULL OR mf.received_at < $9)))
      ORDER BY t.created_at DESC,t.id LIMIT $3 OFFSET $4
    ) SELECT t.id,t.document_id,t.status,t.document_type,r.id AS revision_id,r.version,
      m.received_at,o.display_name AS sender_name,jsonb_array_length(r.issues) AS issue_count,s.media_asset_id,
      t.factory_id,CASE WHEN $10::boolean THEN r.extraction END AS extraction,
      k.code AS assigned_code
      FROM page t
      LEFT JOIN kloter_codes k ON $10::boolean AND k.document_id=t.document_id AND k.factory_id=t.factory_id
      JOIN document_revisions r ON r.id=t.revision_id JOIN document_submissions s ON s.id=r.submission_id
      JOIN whatsapp_inbound_messages m ON m.id=s.inbound_message_id JOIN operator_contacts o ON o.id=m.operator_id
      ORDER BY t.created_at DESC,t.id`,
      [user, status, limit, (page - 1) * limit, factory === undefined ? null : requireUuid(factory),
        revision === undefined ? null : requireUuid(revision), documentType ?? null, from, before, filters.lotContext === true]);
    const pageLinks = filters.lotContext ? await reviewLinks(this.db, rows.map(row => ({
      factory_id: row.factory_id, document_id: row.document_id, extraction: row.extraction,
    }))) : [];
    const fallback = new Map<string, { id: string; intake_document_id: string | null }[]>();
    const pending = rows.filter((row, index) => filters.lotContext && row.assigned_code && row.extraction
      && row.document_type === 'TRUCK_ARRIVAL_NOTE' && !pageLinks[index].some(link => link.status !== 'UNMATCHED'));
    if (pending.length) {
      const result = await this.db.query<{ document_id: string; id: string; intake_document_id: string | null }>(`
        WITH requests AS (
          SELECT DISTINCT * FROM unnest($1::uuid[], $2::uuid[], $3::text[]) AS req(document_id,factory_id,code)
        )
        SELECT r.document_id,l.id,i.ocr_document_id AS intake_document_id FROM requests r
        JOIN sobatnira.lots l ON l.factory_id=r.factory_id AND upper(regexp_replace(l.display_code,'[^[:alnum:]]','','g'))=r.code
        LEFT JOIN sobatnira.intake_records i ON i.lot_id=l.id AND i.factory_id=l.factory_id AND NOT i.is_synthetic`,
      [pending.map(row => row.document_id), pending.map(row => row.factory_id), pending.map(row => codeKey(row.assigned_code))]);
      for (const row of result.rows) {
        const group = fallback.get(row.document_id) ?? [];
        group.push(row);
        fallback.set(row.document_id, group);
      }
    }
    const items = rows.map(({ factory_id, extraction, assigned_code, ...task }, index) => {
      if (!filters.lotContext) return task;
      const links = pageLinks[index];
      const references = links.flatMap<{ code: string; lot_id: string | null }>(link => {
        if (link.status === 'MATCHED' && link.lot) {
          return [{ code: link.lot.code ?? link.code, lot_id: link.lot.id }];
        }
        if (link.status === 'PENDING') return [{ code: link.code, lot_id: null }];
        return [];
      });
      const blocks = extraction?.document_type === 'PRODUCTION_NOTE' ? extraction.cane_blocks?.length ?? 0 : 0;
      let unresolved = !references.length || links.some(link => !['MATCHED', 'PENDING'].includes(link.status))
        || blocks > links.length;
      // The confirmed truck receives an official kloter code before its lot is booked.
      if (task.document_type === 'TRUCK_ARRIVAL_NOTE' && assigned_code && extraction &&
          !links.some(link => ['AMBIGUOUS', 'DUPLICATE'].includes(link.status))) {
        if (references.length) unresolved = false;
        else {
          const candidates = fallback.get(task.document_id) ?? [];
          if (candidates.length === 0 || (candidates.length === 1 &&
              (!candidates[0].intake_document_id || candidates[0].intake_document_id === task.document_id))) {
            references.push({ code: assigned_code, lot_id: candidates[0]?.id ?? null });
            unresolved = false;
          }
        }
      }
      return { ...task, lot_context: { references, unresolved } };
    });
    return { items, page, page_size: limit };
  }

  async detail(user: string, id: string) {
    return this.db.transaction(async (db) => {
      const { rows: [task] } = await db.query(`SELECT t.*,d.factory_id,d.document_type,r.version,r.extraction,r.issues,r.operator_status,
        r.processing_status,r.submission_id,s.media_asset_id,d.current_revision_id,m.received_at,o.display_name AS sender_name,a.role
        FROM admin_review_tasks t JOIN source_documents d ON d.id=t.document_id
        JOIN review_memberships a ON a.factory_id=d.factory_id AND a.user_id=$1 AND a.active AND ${ACTIVE_REVIEW_ACCESS_SQL}
        JOIN document_revisions r ON r.id=t.revision_id JOIN document_submissions s ON s.id=r.submission_id
        JOIN whatsapp_inbound_messages m ON m.id=s.inbound_message_id JOIN operator_contacts o ON o.id=m.operator_id
        WHERE t.id=$2`, [user, id]);
      if (!task) throw new NotFoundException('Pekerjaan tidak ditemukan');
      const { rows: history } = await db.query(`SELECT r.id,r.version,r.parent_revision_id,r.processing_status,r.operator_status,
        s.media_asset_id,r.created_at,c.confirmed_at,o.display_name AS confirmed_by
        FROM document_revisions r JOIN document_submissions s ON s.id=r.submission_id
        LEFT JOIN operator_confirmations c ON c.revision_id=r.id LEFT JOIN operator_contacts o ON o.id=c.operator_id
        WHERE r.document_id=$1 AND r.version<=$2 ORDER BY r.version DESC`, [task.document_id, task.version]);
      const { rows: auditTrail } = await db.query(`SELECT e.action,e.revision_id,e.created_at FROM audit_events e
        JOIN document_revisions r ON r.id=e.revision_id WHERE e.document_id=$1 AND r.version<=$2
        ORDER BY e.created_at,e.id`, [task.document_id, task.version]);
      let intake: PostedIntake | null = null;
      if (task.document_type === 'TRUCK_ARRIVAL_NOTE' && task.status === 'VALIDATED') {
        const result = await db.query<PostedIntake>(`SELECT i.id,i.lot_id,i.supplier_id,
          COALESCE(c.quantity_after,i.initial_net_weight_kg)::text AS net_weight_kg,
          i.occurred_at AS received_at,i.ocr_document_id AS document_id,
          COALESCE(c.revision_id,i.ocr_revision_id) AS revision_id
          FROM sobatnira.intake_records i LEFT JOIN sobatnira.stock_reconciliations c
            ON c.intake_record_id=i.id AND c.revision_id=$3
          WHERE i.factory_id=$1 AND i.ocr_document_id=$2 AND (i.ocr_revision_id=$3 OR c.revision_id=$3)`,
        [task.factory_id, task.document_id, task.revision_id]);
        intake = result.rows[0] ?? null;
      }
      const milling = task.document_type === 'PRODUCTION_NOTE'
        ? await this.productionMilling.posted(db, task.factory_id, task.document_id, task.version, task.extraction) : [];
      const suggestions = task.extraction ? juiceSuggestions(task.extraction) : {};
      // The recorded total also holds what other sheets brought to the same kloter.
      for (const { cane_label, other_sheets_liters } of milling) if (cane_label in suggestions) suggestions[cane_label] += other_sheets_liters;
      const reconciliations = await this.stockReconciliation.history(db, task.factory_id, task.document_id, task.version);
      const { submission_id, ...detail } = task;
      const issues = task.status === 'PENDING_VALIDATION' && task.extraction
        ? withOutputIssues(task.extraction, task.issues, submission_id) : task.issues;
      const links = task.status === 'PENDING_VALIDATION' ? await kloterLinks(db, task.factory_id, task.document_id, task.extraction) : [];
      return { ...detail, issues, revisions: history, operator_confirmation: history.find((row) => row.confirmed_at) ?? null,
        intake, milling, reconciliations, audit: auditTrail, kloter: await findKloter(db, task.document_id), kloter_links: links,
        juice_suggestions: suggestions,
        actions: task.current_revision_id !== task.revision_id ? [] : task.status === 'PENDING_VALIDATION'
          ? ['CORRECT', 'VALIDATE', 'RETURN'] : task.status === 'MANUAL_REVIEW_REQUIRED' ? ['MANUAL_ENTRY', 'RETURN']
            : task.status === 'VALIDATED' && (intake || milling.length) ? ['RECONCILE'] : [] };
    },true);
  }

  intakeLots(user: string, id: string, query: unknown) {
    return this.productionLots(user, id, query, 'TRUCK_ARRIVAL_NOTE');
  }

  productionLots(user: string, id: string, query: unknown, documentType: 'TRUCK_ARRIVAL_NOTE' | 'PRODUCTION_NOTE') {
    const page = parsePage(query);
    return this.db.transaction(async (db) => {
      const { rows: [task] } = await db.query<{ factory_id: string }>(`SELECT d.factory_id
        FROM admin_review_tasks t JOIN source_documents d ON d.id=t.document_id
        JOIN review_memberships a ON a.factory_id=d.factory_id AND a.user_id=$1 AND a.active AND ${ACTIVE_REVIEW_ACCESS_SQL}
        WHERE t.id=$2 AND d.document_type=$3 AND t.status='PENDING_VALIDATION'
          AND d.current_revision_id=t.revision_id FOR SHARE OF a`, [user, id, documentType]);
      if (!task) throw new NotFoundException('Pekerjaan produksi tidak ditemukan.');
      return documentType === 'TRUCK_ARRIVAL_NOTE' ? this.truckIntake.choices(db, user, task.factory_id, page)
        : this.productionMilling.choices(db, user, task.factory_id, page);
    });
  }

  async unreadNotifications(user: string, factory?: string) {
    const { rows: [result] } = await this.db.query<{ unread_count: number }>(`SELECT count(*)::int AS unread_count
      FROM admin_review_notifications n JOIN admin_review_tasks t ON t.id=n.task_id AND t.status='PENDING_VALIDATION'
      JOIN source_documents d ON d.id=t.document_id
      JOIN review_memberships a ON a.factory_id=d.factory_id AND a.user_id=n.user_id AND a.active AND ${ACTIVE_REVIEW_ACCESS_SQL} AND a.role='ADMIN'
      WHERE n.user_id=$1 AND n.read_at IS NULL AND ($2::uuid IS NULL OR d.factory_id=$2)`,
      [user, factory === undefined ? null : requireUuid(factory)]);
    return result;
  }

  async markNotificationRead(user: string, id: string, revision?: string) {
    await this.db.query(`WITH task AS (
      SELECT t.id,t.document_id,t.revision_id,t.status,t.created_at,d.current_revision_id,a.role
      FROM admin_review_tasks t JOIN source_documents d ON d.id=t.document_id
      JOIN review_memberships a ON a.factory_id=d.factory_id AND a.user_id=$1 AND a.active AND ${ACTIVE_REVIEW_ACCESS_SQL}
      WHERE t.id=$2 AND ($3::uuid IS NULL OR t.revision_id=$3)
    ), opened AS (
      INSERT INTO audit_events (document_id,revision_id,action,actor_id,details)
      SELECT document_id,revision_id,'REVIEW_OPENED',$1,jsonb_build_object('task_id',id,'task_created_at',created_at)
      FROM task WHERE revision_id=$3 AND revision_id=current_revision_id
        AND status IN ('PENDING_VALIDATION','MANUAL_REVIEW_REQUIRED')
      ON CONFLICT (revision_id,actor_id) WHERE action='REVIEW_OPENED' DO NOTHING
    ) UPDATE admin_review_notifications n SET read_at=now()
      FROM task WHERE n.task_id=task.id AND n.user_id=$1 AND task.role='ADMIN' AND n.read_at IS NULL`,
    [user, id, revision ?? null]);
    return { acknowledged: true };
  }

  async asset(user: string, task: string, asset: string) {
    const { rows: [record] } = await this.db.query(`SELECT m.object_key,m.mime_type,m.sha256,m.size_bytes,m.factory_id,cf.tenant_id FROM admin_review_tasks t
      JOIN source_documents d ON d.id=t.document_id JOIN sobatnira.factories cf ON cf.id=d.factory_id JOIN review_memberships a ON a.factory_id=d.factory_id AND a.user_id=$1 AND a.active AND ${ACTIVE_REVIEW_ACCESS_SQL}
      JOIN document_revisions tr ON tr.id=t.revision_id
      JOIN document_revisions r ON r.document_id=d.id AND r.version<=tr.version
      JOIN document_submissions s ON s.id=r.submission_id JOIN media_assets m ON m.id=s.media_asset_id AND m.factory_id=d.factory_id
      WHERE t.id=$2 AND m.id=$3 LIMIT 1`, [user, task, asset]);
    if (!record) throw new NotFoundException('Foto tidak ditemukan');
    return record as { object_key: string; mime_type: string; sha256: string; size_bytes: number; tenant_id: string; factory_id: string };
  }

  /** A receipt the admin fills in has no KIRIM; it gets its kloter code once the date and sender are known. */
  private async identify(db: PoolClient, doc: { id: string; factory_id: string }, submissionId: string, note: Note) {
    if (note.document_type !== 'TRUCK_ARRIVAL_NOTE') return;
    const { arrival_date: date, supplier_name: supplier } = note.header as Record<string, Field>;
    if (date.status !== 'READ' || supplier.status !== 'READ') return;
    const { rows: [sent] } = await db.query<{ operator_id: string }>(`SELECT m.operator_id FROM document_submissions s
      JOIN whatsapp_inbound_messages m ON m.id=s.inbound_message_id WHERE s.id=$1`, [submissionId]);
    await assignKloterCode(db, { documentId: doc.id, factoryId: doc.factory_id, operatorId: sent.operator_id,
      supplier: String(supplier.normalized_value), receiptDate: String(date.normalized_value), confirmedAt: new Date() });
  }

  async change(user: string, document: string, action: 'CORRECT' | 'VALIDATE' | 'RETURN' | 'MANUAL_ENTRY' | 'RECONCILE', key: string | undefined,
    body: Record<string, unknown> | undefined) {
    if (!body || !key || !/^[A-Za-z0-9_-]{12,128}$/.test(key) || !Number.isSafeInteger(body.expected_version)) {
      throw new BadRequestException('Versi revisi dan Idempotency-Key wajib');
    }
    const revisionId = requireUuid(body.revision_id);
    const reconciliation = action === 'RECONCILE' ? parseStockReconciliation(body) : null;
    const lotSelection = body.lot_id === undefined && body.supplier_id === undefined ? [] : [body.lot_id, body.supplier_id];
    const fingerprint = createHash('sha256').update(JSON.stringify([document, action, revisionId, body.expected_version,
      body.field_path, body.value, body.decision, body.reason_code, body.comment, body.request_operator_follow_up, body.note,
      ...(action === 'MANUAL_ENTRY' ? [body.document_type, body.values, body.rows_per_block] : []), ...lotSelection,
      ...(body.milling === undefined ? [] : [body.milling]),
      ...(body.juice_top_ups === undefined ? [] : [{ juice_top_ups: body.juice_top_ups }]), ...(reconciliation ? [reconciliation] : [])])).digest('hex');
    return this.db.transaction(async (db) => {
      const { rows: [doc] } = await db.query(`SELECT d.* FROM source_documents d
        JOIN review_memberships a ON a.factory_id=d.factory_id AND a.user_id=$1 AND a.active AND ${ACTIVE_REVIEW_ACCESS_SQL}
        WHERE d.id=$2 FOR UPDATE OF d FOR SHARE OF a`, [user, document]);
      if (!doc) throw new NotFoundException('Dokumen tidak ditemukan');
      const productionAccess = reconciliation ? await requireProductionAccess(db, user, doc.factory_id) : null;
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`mobile:${user}:${key}`]);
      const { rows: [prior] } = await db.query(`SELECT * FROM mobile_review_actions WHERE user_id=$1 AND idempotency_key=$2`, [user, key]);
      if (prior) {
        if (prior.fingerprint !== fingerprint) throw new ConflictException('IDEMPOTENCY_MISMATCH');
        return prior.outcome;
      }
      if (doc.current_revision_id !== revisionId) throw new ConflictException('STALE_REVISION');
      const { rows: [base] } = await db.query<Revision>('SELECT * FROM document_revisions WHERE id=$1', [revisionId]);
      if (base.version !== body.expected_version) throw new ConflictException('STALE_REVISION');
      const { rows: [task] } = await db.query(`SELECT * FROM admin_review_tasks WHERE revision_id=$1
        AND status=ANY($2::text[]) FOR UPDATE`, [revisionId, reconciliation
        ? ['VALIDATED'] : ['PENDING_VALIDATION', 'MANUAL_REVIEW_REQUIRED']]);
      if (!task) throw new ConflictException(reconciliation ? 'Koreksi stok memerlukan revisi sah.' : 'Revisi tidak berada di antrean terbuka');
      if ((action === 'MANUAL_ENTRY' && task.status !== 'MANUAL_REVIEW_REQUIRED') ||
          (['CORRECT','VALIDATE'].includes(action) && task.status !== 'PENDING_VALIDATION')) {
        throw new ConflictException('Aksi tidak tersedia untuk status tugas ini');
      }
      let outcome;
      if (reconciliation && productionAccess) {
        if (!base.extraction) throw new ConflictException('Revisi sah belum memiliki data nota.');
        let extraction = base.extraction;
        if (extraction.document_type === 'TRUCK_ARRIVAL_NOTE') {
          const weight = Number(reconciliation.quantity);
          if (weight <= 0 || String(weight) !== reconciliation.quantity) {
            throw new BadRequestException('Berat kg harus positif dan presisinya harus dapat disimpan pada revisi nota.');
          }
          extraction = correctField(extraction, 'header.net_weight_kg', weight, 'ADMIN_CORRECTION');
        }
        const revision = await editRevision(db, base, extraction, '', 'ADMIN');
        const adjustment = await this.stockReconciliation.post(db, productionAccess, base, revision, reconciliation);
        await db.query(`INSERT INTO document_approvals (document_id,revision_id,user_id,note) VALUES ($1,$2,$3,$4)`,
          [document, revision.id, user, reconciliation.reason]);
        const nextTask = await db.query<{ id: string }>(`INSERT INTO admin_review_tasks (document_id,revision_id,status)
          VALUES ($1,$2,'VALIDATED') RETURNING id`, [document, revision.id]);
        await audit(db, revision, 'ADMIN_STOCK_RECONCILED', user, adjustment);
        outcome = { task_id: nextTask.rows[0].id, revision_id: revision.id, version: revision.version,
          status: 'VALIDATED', reconciliation: adjustment };
      } else if (action === 'MANUAL_ENTRY') {
        if (base.extraction || typeof body.note !== 'string' || !body.note.trim() || body.note.length > 1000) {
          throw new BadRequestException('Catatan pemeriksaan foto wajib untuk isian manual');
        }
        const note = manualNote(body);
        confirmHumanOutput(note, '', base.submission_id);
        if (doc.document_type !== 'UNKNOWN' && note.document_type !== doc.document_type) throw new ConflictException('Jenis nota berbeda dari dokumen sumber');
        const revision = await editRevision(db, { ...base, issues: [] }, note, '', 'ADMIN');
        await db.query('UPDATE source_documents SET document_type=$2 WHERE id=$1', [document, note.document_type]);
        await db.query(`UPDATE admin_review_tasks SET revision_id=$2,status='PENDING_VALIDATION' WHERE id=$1`, [task.id, revision.id]);
        await this.identify(db, doc, revision.submission_id, note);
        await audit(db, revision, 'ADMIN_MANUAL_DRAFT', user, { note: body.note.trim(), source_revision_id: base.id });
        outcome = { revision_id: revision.id, version: revision.version, status: 'PENDING_VALIDATION' };
      } else if (action === 'CORRECT') {
        if (!base.extraction || typeof body.field_path !== 'string') throw new BadRequestException('Field koreksi wajib');
        const value = body.field_path.endsWith('.cane_label') ? await officialCode(db, doc.factory_id, body.value) : body.value;
        const edited = correctField(base.extraction, body.field_path, value, 'ADMIN_CORRECTION', base.submission_id);
        const revision = await editRevision(db, base, edited, body.field_path, 'ADMIN');
        await db.query('UPDATE admin_review_tasks SET revision_id=$2 WHERE id=$1', [task.id, revision.id]);
        await this.identify(db, doc, base.submission_id, edited);
        const previous = fields(base.extraction).find(([path]) => path === body.field_path)?.[1];
        await audit(db, revision, 'ADMIN_CORRECTED', user, { field_path: body.field_path,
          previous_revision_id: base.id, before: previous?.normalized_value ?? null, after: value });
        outcome = { revision_id: revision.id, version: revision.version, status: 'PENDING_VALIDATION' };
      } else if (action === 'VALIDATE') {
        if (body.decision !== 'VALIDATED' || (body.note !== undefined && (typeof body.note !== 'string' || body.note.length > 1000))) {
          throw new BadRequestException('Keputusan validasi tidak valid');
        }
        if (!base.extraction || withOutputIssues(base.extraction, base.issues, base.submission_id)
          .some(blocksApproval) ||
            fields(base.extraction).some(([path, field]) => ['AMBIGUOUS','ILLEGIBLE'].includes(field.status) && !optionalField(path)) ||
            !fields(base.extraction).some(([, field]) => field.status === 'READ' && field.normalized_value !== null)) {
          throw new ConflictException('Selesaikan konflik hasil ekstraksi sebelum validasi');
        }
        if (base.extraction.document_type === 'TRUCK_ARRIVAL_NOTE') {
          const header = new Map(fields(base.extraction.header, 'header'));
          const value = (path: string) => {
            const field = header.get(`header.${path}`);
            return field?.status === 'READ' ? field.normalized_value : null;
          };
          const weight = value('net_weight_kg');
          if (!value('arrival_date') || !value('supplier_name') || !value('cane_type') || typeof weight !== 'number' || weight <= 0) {
            throw new ConflictException('Lengkapi tanggal kedatangan, pemasok, jenis tebu, dan berat bersih positif sebelum validasi');
          }
        }
        await db.query(`INSERT INTO document_approvals (document_id,revision_id,user_id,note) VALUES ($1,$2,$3,$4)`,
          [document, revisionId, user, body.note ?? null]);
        const intake = doc.document_type === 'TRUCK_ARRIVAL_NOTE'
          ? await this.truckIntake.post(db, {
            documentId: document, revisionId, userId: user, factoryId: doc.factory_id,
            lotId: requireUuid(body.lot_id), supplierId: requireUuid(body.supplier_id), note: base.extraction,
          }) : null;
        const milling = doc.document_type === 'PRODUCTION_NOTE'
          ? await this.productionMilling.post(db, {
            documentId: document, revisionId, version: base.version, userId: user, factoryId: doc.factory_id,
            note: base.extraction, mappings: body.milling, topUps: body.juice_top_ups,
          }) : null;
        await db.query(`UPDATE admin_review_tasks SET status='VALIDATED' WHERE id=$1`, [task.id]);
        await enqueueNotice(db, revisionId, 'ADMIN_VALIDATED');
        await noteReported(db, { factoryId: doc.factory_id, documentId: document, taskId: task.id, note: base.extraction, unapproved: false, at: new Date() });
        await audit(db, base, 'ADMIN_VALIDATED', user, intake ? { intake_record_id: intake.id, lot_id: intake.lot_id }
          : milling ? { milling_record_ids: milling.map(({ id }) => id),
            ...(body.juice_top_ups === undefined ? {} : { juice_top_ups: body.juice_top_ups }) } : undefined);
        outcome = { revision_id: revisionId, version: base.version, status: 'VALIDATED',
          ...(intake ? { intake } : {}), ...(milling ? { milling } : {}) };
      } else {
        if (typeof body.reason_code !== 'string' || !/^[A-Z_]{1,64}$/.test(body.reason_code) ||
            typeof body.comment !== 'string' || body.comment.length < 1 || body.comment.length > 1000 ||
            typeof body.request_operator_follow_up !== 'boolean') throw new BadRequestException('Alasan pengembalian wajib');
        await db.query(`UPDATE admin_review_tasks SET status='RETURNED_FOR_CORRECTION' WHERE id=$1`, [task.id]);
        // The previous confirmation and its audit remain bound to the old revision.
        if (body.request_operator_follow_up && base.extraction) {
          const revision = await editRevision(db, base, base.extraction, '', 'OPERATOR');
          await audit(db, revision, 'OPERATOR_FOLLOW_UP_REQUESTED', user, { reason_code: body.reason_code, comment: body.comment });
          await enqueueNotice(db, revision.id, 'ADMIN_RETURNED');
        } else if (body.request_operator_follow_up) {
          await audit(db, base, 'OPERATOR_FOLLOW_UP_REQUESTED', user, { reason_code: body.reason_code, comment: body.comment });
          await enqueueNotice(db, base.id, 'ADMIN_RETURNED');
        }
        await audit(db, base, 'ADMIN_RETURNED', user, { reason_code: body.reason_code, comment: body.comment,
          request_operator_follow_up: body.request_operator_follow_up });
        outcome = { revision_id: revisionId, version: base.version, status: 'RETURNED_FOR_CORRECTION' };
      }
      await db.query(`INSERT INTO mobile_review_actions (user_id,idempotency_key,fingerprint,outcome) VALUES ($1,$2,$3,$4)`,
        [user, key, fingerprint, JSON.stringify(outcome)]);
      return outcome;
    });
  }
}
