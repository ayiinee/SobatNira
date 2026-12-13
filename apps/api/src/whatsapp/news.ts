import { Logger } from '@nestjs/common';
import { Field, Note } from '../documents/contracts';
import { findKloter } from '../documents/kloter-code';
import { Queryable } from '../documents/kloter-links';
import { cookedOn, lotOutput } from './factory-status';
import { AUDIENCE, NewsKind, rolesEnabled } from './links';

export type NewsData = { code?: string; lotId?: string; documentId?: string; taskId?: string; caneKg?: number; caneType?: string | null;
  brix?: number | null; arrivedAt?: string;
  /** The receipt is of another day, so only the date of arrival is known. */
  estimated?: boolean;
  firstPanAt?: string | null; productionDate?: string | null; unapproved?: boolean; updated?: boolean;
  grades?: Array<{ code: string; kg: string }>; waitHours?: number; note?: string;
  /** For a summary: what else happened in the shift. */
  done?: string[]; noReport?: boolean;
  /** Platform news: quota alerts and support access. */
  event?: 'QUOTA' | 'REQUESTED' | 'OPENED' | 'ENDED'; quotaKind?: 'NOTE' | 'AI_REPORT'; threshold?: number; used?: number; quota?: number;
  views?: number; period?: string; reason?: string; expiresAt?: string; revoked?: boolean };

type Reported = { factoryId: string; documentId: string; taskId: string; note: Note; unapproved: boolean; at: Date };

/** Call inside the transaction of the event: news of a rolled back event never existed. Returns false when it is already known. */
export async function recordNews(db: Queryable, news: { factoryId: string; kind: NewsKind; key: string; data: NewsData; occurredAt: Date }) {
  if (!rolesEnabled()) return false;
  const { rows: [created] } = await db.query<{ id: string }>(`INSERT INTO sobatnira.whatsapp_news
      (tenant_id,factory_id,kind,dedupe_key,data,occurred_at)
    SELECT tenant_id,id,$2,$3,$4,$5 FROM sobatnira.factories WHERE id=$1
    ON CONFLICT (factory_id,kind,dedupe_key) DO NOTHING RETURNING id`,
  [news.factoryId, news.kind, news.key, JSON.stringify(news.data), news.occurredAt]);
  if (!created) return false;
  const roles = (['admin', 'owner'] as const).filter(role => AUDIENCE[news.kind][role]);
  await db.query(`INSERT INTO sobatnira.whatsapp_deliveries (tenant_id,factory_id,link_id,news_id)
    SELECT l.tenant_id,l.factory_id,l.id,$2 FROM sobatnira.whatsapp_links l
    JOIN sobatnira.factory_memberships m ON (m.tenant_id,m.factory_id,m.user_id)=(l.tenant_id,l.factory_id,l.user_id)
    WHERE l.factory_id=$1 AND l.bound_at IS NOT NULL AND l.revoked_at IS NULL AND m.is_active AND m.role=ANY($3::text[])`,
  [news.factoryId, created.id, roles]);
  return true;
}

/** News is an extra: when it cannot be saved, KIRIM, approval and closing go on without it. */
export async function beside(db: Queryable, work: () => Promise<void>) {
  if (!rolesEnabled()) return;
  await db.query('SAVEPOINT whatsapp_news');
  try { await work(); } catch (error) {
    await db.query('ROLLBACK TO SAVEPOINT whatsapp_news');
    new Logger('WhatsAppNews').warn(`Kabar WhatsApp tidak tersimpan: ${error instanceof Error ? error.name : 'Error'} ${(error as { code?: string }).code ?? ''}`.trim());
  }
  await db.query('RELEASE SAVEPOINT whatsapp_news');
}

/** A truck or the kloter of a production page, told at KIRIM or at an approval without one, whichever is first. */
export const noteReported = (db: Queryable, input: Reported) => beside(db, async () => {
  const { factoryId, documentId, taskId, note, unapproved, at: occurredAt } = input;
  if (note.document_type === 'TRUCK_ARRIVAL_NOTE') {
    const kloter = await findKloter(db, documentId);
    const header = note.header as Record<string, Field>;
    const value = <T>(name: string) => (header[name]?.status === 'READ' ? header[name].normalized_value : null) as T | null;
    await recordNews(db, { factoryId, kind: 'TRUCK_IN', key: documentId, occurredAt, data: { code: kloter?.code, documentId, taskId,
      caneKg: Number(value('net_weight_kg') ?? 0), caneType: value<string>('cane_type'), brix: value<number>('brix'),
      arrivedAt: kloter?.arrived_at, estimated: kloter?.arrival_estimated, unapproved } });
  } else if (note.document_type === 'PRODUCTION_NOTE') {
    // One order for everyone, so two pages with the same kloter never wait for each other.
    for (const { key, code, firstPanAt, productionDate } of cookedOn(note).sort((a, b) => a.key < b.key ? -1 : 1)) {
      await recordNews(db, { factoryId, kind: 'COOKING', key, occurredAt, data: { code, documentId, taskId, firstPanAt, productionDate, unapproved } });
    }
  }
});

export const lotClosed = (db: Queryable, scope: { tenantId: string; factoryId: string }, lotId: string,
  closure: { closureId: string; closedAt: Date }) => beside(db, async () => {
  const { rows: [lot] } = await db.query<{ code: string; cane_kg: string | null; updated: boolean }>(`SELECT
      COALESCE(l.display_code,left(l.id::text,8)) AS code,
      (SELECT sum(net_weight_kg)::text FROM sobatnira.intake_records i
        WHERE (i.tenant_id,i.factory_id,i.lot_id)=(l.tenant_id,l.factory_id,l.id) AND NOT i.is_synthetic) AS cane_kg,
      EXISTS (SELECT 1 FROM sobatnira.lot_closures c WHERE (c.tenant_id,c.factory_id,c.lot_id)=(l.tenant_id,l.factory_id,l.id)
        AND NOT c.is_synthetic AND c.reopened_at IS NOT NULL) AS updated
    FROM sobatnira.lots l WHERE l.tenant_id=$1 AND l.factory_id=$2 AND l.id=$3`, [scope.tenantId, scope.factoryId, lotId]);
  const { grades } = await lotOutput(db, scope, lotId);
  await recordNews(db, { factoryId: scope.factoryId, kind: 'LOT_DONE', key: closure.closureId, occurredAt: closure.closedAt,
    data: { code: lot.code, lotId, caneKg: Number(lot.cane_kg ?? 0), grades, updated: lot.updated } });
});
