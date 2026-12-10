import { Injectable } from '@nestjs/common';
import { PoolClient } from 'pg';
import { asFactoryUser } from '../auth/factory-principal';
import { FactoryAccess } from '../auth/auth.types';
import { Field, Note } from '../documents/contracts';
import { Database } from '../documents/database';
import { codeKey, Queryable, sectionDate } from '../documents/kloter-links';
import { finishDates } from '../production/batch-sources';

export type Position = { code: string; lotId: string | null; documentId: string | null; supplier: string; caneKg: number;
  /** PENDING: reported, not approved. WAITING: official, not milled. COOKING: on a production page. DONE: closed. */
  stage: 'PENDING' | 'WAITING' | 'COOKING' | 'DONE';
  unapproved: boolean; arrivedAt: string;
  /** Until now, or until cooking started. */
  waitHours: number;
  pans: number; firstPanAt: string | null; productionDate: string | null };
export type Amount = { kg: string; lots: number };
export type ReviewTask = { taskId: string; documentId: string; code?: string; type: string; label: string; since: string; manual: boolean };
export type FactoryStatus = { at: string; unmilled: Amount; milled24h: Amount; lateApproved: Amount;
  pendingIn: { kg: string; notes: number }; pendingCooking: Amount; tasks: ReviewTask[]; positions: Position[] };
export type LotTrace = Position & { approvedAt: string | null; milledAt: string | null; batches: number; sugarKg: string | null;
  grades: Array<{ code: string; kg: string }>; closedAt: string | null;
  /** The newest production page that names it. */
  pageId: string | null };

const HOUR = 3_600_000;
/** A milled kloter that nobody closes leaves the list after this many days without milling or pages. */
const COOKING_DAYS = 3;
const PAGE_DAYS = 30;

type Block = { cane_label: Field; batches: Array<{ pan_number: Field; cooking: { jam_turun: Field } }> };
export type Cooked = { key: string; code: string; pans: number; firstPanAt: string | null; productionDate: string | null };
const read = (field?: Field) => field?.status === 'READ' ? field.normalized_value : null;

/** The kloter on a production page with their pans. The page has finish times only, so this is never a start time. */
export function cookedOn(note: Note): Cooked[] {
  const found = new Map<string, Cooked>();
  (note.cane_blocks as Block[]).forEach((block, index) => {
    const code = read(block.cane_label), key = codeKey(code);
    if (!key) return;
    const day = sectionDate(note, index) as string | null;
    const rows = block.batches.filter(row => read(row.pan_number) !== null || read(row.cooking.jam_turun) !== null);
    const times = rows.map(row => read(row.cooking.jam_turun) as string | null);
    const dates = finishDates(times, day);
    const finished = times.flatMap((time, row) => time && dates[row] ? [new Date(`${dates[row]}T${time}:00+07:00`).toISOString()] : []);
    found.set(key, join(found.get(key), { key, code: String(code), pans: rows.length, firstPanAt: finished.sort()[0] ?? null, productionDate: day }));
  });
  return [...found.values()];
}

const earliest = (a: string | null, b: string | null) => a && b ? a < b ? a : b : a ?? b;
const join = (a: Cooked | undefined, b: Cooked): Cooked => a ? { ...a, pans: a.pans + b.pans,
  firstPanAt: earliest(a.firstPanAt, b.firstPanAt), productionDate: earliest(a.productionDate, b.productionDate) } : b;

/**
 * The content of a note that counts as reported: the newest revision the operator confirmed, the admin corrected after that,
 * or the admin approved. A returned report does not count until it is sent again.
 */
const REPORTED = `JOIN LATERAL (SELECT r.version,r.extraction,r.created_at,
    EXISTS (SELECT 1 FROM admin_review_tasks t JOIN document_revisions v ON v.id=t.revision_id
      WHERE t.document_id=d.id AND t.status='VALIDATED' AND v.version>=r.version) AS approved
  FROM document_revisions r WHERE r.document_id=d.id AND r.extraction IS NOT NULL AND (
    EXISTS (SELECT 1 FROM operator_confirmations c WHERE c.revision_id=r.id)
    OR EXISTS (SELECT 1 FROM admin_review_tasks t WHERE t.revision_id=r.id AND (t.status='VALIDATED' OR (t.status='PENDING_VALIDATION'
      AND EXISTS (SELECT 1 FROM operator_confirmations c JOIN document_revisions v ON v.id=c.revision_id WHERE v.document_id=d.id)))))
  AND (EXISTS (SELECT 1 FROM admin_review_tasks t JOIN document_revisions v ON v.id=t.revision_id
      WHERE t.document_id=d.id AND t.status='VALIDATED' AND v.version>=r.version)
    OR NOT EXISTS (SELECT 1 FROM admin_review_tasks t JOIN document_revisions v ON v.id=t.revision_id
      WHERE t.document_id=d.id AND t.status='RETURNED_FOR_CORRECTION' AND v.version>=r.version))
  ORDER BY r.version DESC LIMIT 1) x ON true`;

type LotRow = { id: string; code: string | null; kloter: string | null; document_id: string | null; supplier: string; cane_kg: string;
  balance: string; arrived_at: Date; approved_at: Date; milled_at: Date | null; pans: number | null; closed_at: Date | null };
type ReceiptRow = { document_id: string; code: string; arrived_at: Date; header: Record<string, Field> };
type PageRow = { document_id: string; extraction: Note; approved: boolean; created_at: Date };
type Known = Position & { milledAt: Date | null; approvedAt: Date | null; closedAt: Date | null; balance: number; activeAt: number; pageId: string | null };

@Injectable()
export class FactoryStatusReader {
  constructor(private readonly db: Database) {}

  private run<T>(access: FactoryAccess, work: (db: PoolClient) => Promise<T>) {
    return asFactoryUser(access.userId, access.factoryId, () => this.db.transaction(work, true));
  }

  /** Every kloter that is open, or only the one with this code in any state. */
  private async kloter(db: PoolClient, access: FactoryAccess, now: Date, key: string | null): Promise<Known[]> {
    const scope = [access.tenantId, access.factoryId, key];
    const { rows: lots } = await db.query<LotRow>(`SELECT l.id,l.display_code AS code,k.code AS kloter,i.ocr_document_id AS document_id,
        s.name AS supplier,i.net_weight_kg::text AS cane_kg,l.received_at AS arrived_at,i.approved_at,m.occurred_at AS milled_at,
        m.reported_batch_count AS pans,c.closed_at,
        COALESCE((SELECT sum(e.quantity_delta_kg) FROM sobatnira.cane_stock_entries e
          WHERE (e.tenant_id,e.factory_id,e.lot_id)=(l.tenant_id,l.factory_id,l.id) AND NOT e.is_synthetic),0)::text AS balance
      FROM sobatnira.lots l JOIN sobatnira.suppliers s ON (s.tenant_id,s.id)=(l.tenant_id,l.supplier_id)
      JOIN sobatnira.intake_records i ON (i.tenant_id,i.factory_id,i.lot_id)=(l.tenant_id,l.factory_id,l.id) AND NOT i.is_synthetic
      LEFT JOIN kloter_codes k ON k.document_id=i.ocr_document_id
      LEFT JOIN sobatnira.milling_records m ON (m.tenant_id,m.factory_id,m.lot_id)=(l.tenant_id,l.factory_id,l.id) AND NOT m.is_synthetic
      LEFT JOIN sobatnira.lot_closures c ON (c.tenant_id,c.factory_id,c.lot_id)=(l.tenant_id,l.factory_id,l.id)
        AND NOT c.is_synthetic AND c.reopened_at IS NULL
      WHERE l.tenant_id=$1 AND l.factory_id=$2 AND CASE WHEN $3::text IS NULL THEN c.id IS NULL
        ELSE $3 IN (upper(regexp_replace(l.display_code,'[^[:alnum:]]','','g')),upper(regexp_replace(k.code,'[^[:alnum:]]','','g'))) END
      ORDER BY l.received_at,l.id`, scope);
    const { rows: receipts } = await db.query<ReceiptRow>(`SELECT d.id AS document_id,k.code,k.arrived_at,x.extraction->'header' AS header
      FROM kloter_codes k JOIN source_documents d ON d.id=k.document_id AND d.document_type='TRUCK_ARRIVAL_NOTE' ${REPORTED}
      WHERE d.factory_id=$1 AND NOT x.approved AND ($2::text IS NULL OR upper(regexp_replace(k.code,'[^[:alnum:]]','','g'))=$2)
        AND NOT EXISTS (SELECT 1 FROM sobatnira.intake_records i WHERE i.factory_id=d.factory_id AND i.ocr_document_id=d.id)
      ORDER BY k.arrived_at,k.code`, [access.factoryId, key]);
    // shortcut: one kloter is looked up in all pages of the factory; index their labels past thousands of pages.
    const { rows: pages } = await db.query<PageRow>(`SELECT d.id AS document_id,x.extraction,x.approved,x.created_at
      FROM source_documents d ${REPORTED} WHERE d.factory_id=$1 AND d.document_type='PRODUCTION_NOTE'
        AND ($2 OR x.created_at>$3::timestamptz-make_interval(days=>${PAGE_DAYS}))`, [access.factoryId, key !== null, now]);
    const cooked = new Map<string, Cooked & { reportedAt: number; pageId: string }>();
    for (const page of pages) for (const item of cookedOn(page.extraction)) {
      const before = cooked.get(item.key);
      const at = page.created_at.getTime(), newer = !before || at >= before.reportedAt;
      cooked.set(item.key, { ...join(before, item), reportedAt: newer ? at : before.reportedAt, pageId: newer ? page.document_id : before.pageId });
    }
    const position = (base: Pick<Known, 'code' | 'lotId' | 'documentId' | 'supplier' | 'caneKg' | 'balance' | 'approvedAt' | 'closedAt' | 'milledAt'>,
      keys: string[], arrived: Date, pans: number): Known => {
      const page = keys.map(item => cooked.get(item)).find(Boolean);
      const started = [page?.firstPanAt, base.milledAt?.toISOString()].filter((at): at is string => !!at).sort()[0];
      const stage = base.closedAt ? 'DONE' : page || base.milledAt ? 'COOKING' : base.lotId ? 'WAITING' : 'PENDING';
      const until = stage === 'COOKING' || stage === 'DONE' ? started ? new Date(started) : now : now;
      return { ...base, stage, unapproved: stage === 'PENDING' || (stage === 'COOKING' && !base.milledAt), arrivedAt: arrived.toISOString(),
        waitHours: Math.max(0, Math.round((until.getTime() - arrived.getTime()) / HOUR * 10) / 10),
        pans: Math.max(page?.pans ?? 0, pans), firstPanAt: page?.firstPanAt ?? null, productionDate: page?.productionDate ?? null,
        pageId: page?.pageId ?? null, activeAt: Math.max(page?.reportedAt ?? 0, base.milledAt?.getTime() ?? 0) };
    };
    return [...lots.map(lot => position({ code: lot.code ?? lot.kloter ?? lot.id.slice(0, 8), lotId: lot.id, documentId: lot.document_id,
      supplier: lot.supplier, caneKg: Number(lot.cane_kg), balance: Number(lot.balance), approvedAt: lot.approved_at, closedAt: lot.closed_at,
      milledAt: lot.milled_at }, [lot.code, lot.kloter].map(codeKey).filter(Boolean), lot.arrived_at, lot.pans ?? 0)),
    ...receipts.map(({ document_id, code, arrived_at, header }) => position({ code, lotId: null, documentId: document_id,
      supplier: String(read(header.supplier_name) ?? ''), caneKg: Number(read(header.net_weight_kg) ?? 0), balance: 0, approvedAt: null,
      closedAt: null, milledAt: null }, [codeKey(code)], arrived_at, 0))];
  }

  async read(access: FactoryAccess, now = new Date()): Promise<FactoryStatus> {
    return this.run(access, async db => {
      const known = await this.kloter(db, access, now, null);
      // The balance is the one the app shows, so closed kloter with a remainder count as well.
      const { rows: [stock] } = await db.query<{ kg: string; lots: number }>(`SELECT COALESCE(trim_scale(sum(kg)),0)::text AS kg,
        (count(*) FILTER (WHERE kg>0))::int AS lots FROM (SELECT lot_id,sum(quantity_delta_kg) AS kg FROM sobatnira.cane_stock_entries
          WHERE tenant_id=$1 AND factory_id=$2 AND NOT is_synthetic GROUP BY lot_id) b`, [access.tenantId, access.factoryId]);
      const { rows: [milled] } = await db.query<Record<'kg' | 'late_kg', string> & Record<'lots' | 'late_lots', number>>(`SELECT
          COALESCE(trim_scale(sum(cane_consumed_kg) FILTER (WHERE fresh)),0)::text AS kg,(count(*) FILTER (WHERE fresh))::int AS lots,
          COALESCE(trim_scale(sum(cane_consumed_kg) FILTER (WHERE NOT fresh)),0)::text AS late_kg,(count(*) FILTER (WHERE NOT fresh))::int AS late_lots
        FROM (SELECT cane_consumed_kg,occurred_at>$3::timestamptz-interval '24 hours' AS fresh FROM sobatnira.milling_records
          WHERE tenant_id=$1 AND factory_id=$2 AND NOT is_synthetic
            AND greatest(occurred_at,approved_at)>$3::timestamptz-interval '24 hours') m`, [access.tenantId, access.factoryId, now]);
      const cookingUnapproved = known.filter(item => item.lotId && item.stage === 'COOKING' && item.unapproved);
      const pending = known.filter(item => !item.lotId);
      const total = (items: Known[], weight: (item: Known) => number) => String(Number(items.reduce((sum, item) => sum + weight(item), 0).toFixed(3)));
      const listed = known.filter(item => item.stage !== 'COOKING' || item.unapproved || item.activeAt > now.getTime() - COOKING_DAYS * 24 * HOUR);
      const waiting = listed.filter(item => item.stage !== 'COOKING').sort((a, b) => b.waitHours - a.waitHours);
      const cooking = listed.filter(item => item.stage === 'COOKING').sort((a, b) => b.activeAt - a.activeAt);
      return { at: now.toISOString(), unmilled: stock, milled24h: { kg: milled.kg, lots: milled.lots },
        lateApproved: { kg: milled.late_kg, lots: milled.late_lots },
        pendingIn: { kg: total(pending, item => item.caneKg), notes: pending.length },
        pendingCooking: { kg: total(cookingUnapproved, item => item.balance), lots: cookingUnapproved.length },
        tasks: await this.tasks(db, access), positions: [...waiting, ...cooking].map(visible) };
    });
  }

  /** Open admin tasks, oldest first. The clock starts at the first report since the last approval or return. */
  private async tasks(db: PoolClient, access: FactoryAccess): Promise<ReviewTask[]> {
    const { rows } = await db.query<{ task_id: string; document_id: string; type: string; manual: boolean; since: Date;
      code: string | null; supplier: string | null; day: string | null }>(`
      SELECT t.id AS task_id,d.id AS document_id,d.document_type AS type,t.status='MANUAL_REVIEW_REQUIRED' AS manual,k.code,
        CASE WHEN h #>> '{supplier_name,status}'='READ' THEN h #>> '{supplier_name,normalized_value}' END AS supplier,
        CASE WHEN h #>> '{production_date,status}'='READ' THEN h #>> '{production_date,normalized_value}' END AS day,
        (SELECT min(o.created_at) FROM admin_review_tasks o JOIN document_revisions v ON v.id=o.revision_id
          WHERE o.document_id=d.id AND o.created_at>COALESCE((SELECT max(e.created_at) FROM admin_review_tasks e
              WHERE e.document_id=d.id AND e.status IN ('VALIDATED','RETURNED_FOR_CORRECTION')),'-infinity')
            AND (o.id=t.id OR EXISTS (SELECT 1 FROM operator_confirmations c JOIN document_revisions w ON w.id=c.revision_id
              WHERE w.document_id=d.id AND w.version<=v.version))) AS since
      FROM admin_review_tasks t JOIN source_documents d ON d.id=t.document_id JOIN document_revisions r ON r.id=t.revision_id
      CROSS JOIN LATERAL (SELECT r.extraction->'header' AS h) x LEFT JOIN kloter_codes k ON k.document_id=d.id
      WHERE d.factory_id=$1 AND t.status IN ('PENDING_VALIDATION','MANUAL_REVIEW_REQUIRED') ORDER BY since,t.id`, [access.factoryId]);
    return rows.map(row => ({ taskId: row.task_id, documentId: row.document_id, code: row.code ?? undefined, type: row.type, manual: row.manual, since: row.since.toISOString(),
      label: row.manual ? 'Foto yang tidak terbaca' : row.type === 'PRODUCTION_NOTE'
        ? `Halaman produksi${row.day ? ` ${shortDay(row.day)}` : ''}` : `Nota penerimaan ${row.code ?? row.supplier ?? ''}`.trim() }));
  }

  async lot(access: FactoryAccess, code: string, now = new Date()): Promise<LotTrace | undefined> {
    const key = codeKey(code);
    if (!key) return undefined;
    return this.run(access, async db => {
      const found = (await this.kloter(db, access, now, key)).at(-1);
      if (!found) return undefined;
      const at = (value: Date | null) => value?.toISOString() ?? null;
      return { ...visible(found), approvedAt: at(found.approvedAt), milledAt: at(found.milledAt), closedAt: at(found.closedAt), pageId: found.pageId,
        ...await lotOutput(db, access, found.lotId) };
    });
  }
}

/** Approved batches of one kloter and their sugar. */
export async function lotOutput(db: Queryable, scope: { tenantId: string; factoryId: string }, lotId: string | null) {
  const { rows: [row] } = await db.query<Pick<LotTrace, 'batches' | 'sugarKg' | 'grades'>>(`
    WITH b AS (SELECT id,physical_weight_kg FROM sobatnira.production_batches
      WHERE tenant_id=$1 AND factory_id=$2 AND lot_id=$3 AND NOT is_synthetic AND status='approved')
    SELECT (SELECT count(*)::int FROM b) AS batches,(SELECT trim_scale(sum(physical_weight_kg))::text FROM b) AS "sugarKg",
      COALESCE((SELECT jsonb_agg(g ORDER BY g->>'code') FROM (SELECT jsonb_build_object('code',r.code,'kg',trim_scale(sum(r.weight_kg))::text) AS g
        FROM sobatnira.batch_grade_results r JOIN b ON b.id=r.batch_id GROUP BY r.code) x),'[]'::jsonb) AS grades`,
  [scope.tenantId, scope.factoryId, lotId]);
  return row;
}

function visible({ milledAt, approvedAt, closedAt, balance, activeAt, pageId, ...position }: Known): Position { return position; }

/** "16 Nov" for a calendar day. */
export const shortDay = (day: string) => new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(new Date(`${day}T00:00:00Z`));
