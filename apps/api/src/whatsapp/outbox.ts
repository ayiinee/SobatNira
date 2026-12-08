import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PoolClient } from 'pg';
import { Database } from '../documents/database';
import { Queryable } from '../documents/kloter-links';
import { ACTIVE_OPERATOR_FACTORY_SQL } from '../documents/production-access';
import { Attachment } from './answers';
import { Attachments } from './attachments';
import { bundleText, newsText, summaryText } from './copy';
import { Pending, planDelivery, shiftName } from './delivery-plan';
import { FactoryStatusReader } from './factory-status';
import { Link, WhatsAppLinks } from './links';

export type MessageKind = 'NEWS' | 'SUMMARY' | 'REPLY' | 'REQUEST' | 'REQUEST_ANSWER' | 'OPERATOR_REMINDER';
export type Outgoing = { tenantId: string; factoryId: string; linkId?: string; operatorId?: string; kind: MessageKind; text: string;
  context?: object; choices?: object[]; attachment?: object; availableAt?: Date };
type Claimed = { id: string; link_id: string | null; operator_id: string | null; text: string; attachment: Attachment | null;
  inbound_message_id: string | null; attempts: number; created_at: Date };

// A request must not get lost in a long outage; news is told again in a new message instead.
const LAST_ATTEMPT = `CASE WHEN m.kind IN ('REQUEST','REQUEST_ANSWER') THEN 12 ELSE 5 END`;

/** The outgoing queue, with the claim, begin and receipt rules of the operator notices. */
@Injectable()
export class Outbox {
  private readonly logger = new Logger(Outbox.name);
  constructor(private readonly db: Database, private readonly links: WhatsAppLinks, private readonly status: FactoryStatusReader,
    private readonly attachments: Attachments) {}

  async enqueue(db: Queryable, row: Outgoing) {
    const { rows: [{ id }] } = await db.query<{ id: string }>(`INSERT INTO sobatnira.whatsapp_messages
      (tenant_id,factory_id,link_id,operator_id,kind,text,context,choices,attachment,available_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,COALESCE($10,clock_timestamp())) RETURNING id`,
    [row.tenantId, row.factoryId, row.linkId ?? null, row.operatorId ?? null, row.kind, row.text, JSON.stringify(row.context ?? {}),
      JSON.stringify(row.choices ?? []), row.attachment ? JSON.stringify(row.attachment) : null, row.availableAt ?? null]);
    return id;
  }

  /** The reply to one inbound message, claimed by the caller that sends it. Undefined when that message already has one. */
  async answer(db: Queryable, row: Outgoing, inbound: string) {
    const claim = randomUUID();
    const { rows: [saved] } = await db.query<{ id: string }>(`INSERT INTO sobatnira.whatsapp_messages
      (tenant_id,factory_id,link_id,kind,text,context,choices,attachment,inbound_message_id,status,attempts,claim_token,lease_until)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'SENDING',1,$10,clock_timestamp()+interval '45 seconds')
      ON CONFLICT (link_id,inbound_message_id) DO NOTHING RETURNING id`,
    [row.tenantId, row.factoryId, row.linkId, row.kind, row.text, JSON.stringify(row.context ?? {}), JSON.stringify(row.choices ?? []),
      row.attachment ? JSON.stringify(row.attachment) : null, inbound, claim]);
    return saved && { id: saved.id, claim_token: claim, text: row.text, attachment: !!row.attachment };
  }

  async claim(now = new Date()) {
    await this.expire();
    const message = await this.take() ?? (await this.compose(now) ? await this.take() : undefined);
    return { message: message ?? null };
  }

  private expire() {
    return this.db.transaction(async db => {
      await db.query(`UPDATE sobatnira.whatsapp_messages SET status='UNKNOWN_DELIVERY',claim_token=NULL,lease_until=NULL
        WHERE status='SENDING' AND lease_until<=clock_timestamp() AND dispatch_claim IS NOT NULL`);
      await db.query(`UPDATE sobatnira.whatsapp_messages m SET status='FAILED',claim_token=NULL,lease_until=NULL
        WHERE m.status='SENDING' AND m.lease_until<=clock_timestamp() AND m.attempts>=${LAST_ATTEMPT}`);
      // A reminder is about the current shift only.
      await db.query(`UPDATE sobatnira.whatsapp_messages SET status='CANCELLED' WHERE kind='OPERATOR_REMINDER'
        AND status='QUEUED' AND created_at<clock_timestamp()-interval '1 hour'`);
      // News that certainly did not go out waits for its next message, for one day.
      await db.query(`UPDATE sobatnira.whatsapp_deliveries d SET message_id=NULL
        FROM sobatnira.whatsapp_messages m, sobatnira.whatsapp_news n
        WHERE m.id=d.message_id AND n.id=d.news_id AND m.status='FAILED' AND n.created_at>clock_timestamp()-interval '1 day'`);
    });
  }

  private async take() {
    for (;;) {
      const claim = randomUUID();
      const { rows: [row] } = await this.db.query<Claimed>(`WITH pick AS (
          SELECT m.id FROM sobatnira.whatsapp_messages m WHERE m.attempts<${LAST_ATTEMPT} AND (
            (m.status='QUEUED' AND m.available_at<=clock_timestamp()) OR
            (m.status='SENDING' AND m.lease_until<=clock_timestamp() AND m.dispatch_claim IS NULL))
          ORDER BY m.available_at,m.id LIMIT 1 FOR UPDATE SKIP LOCKED
        ) UPDATE sobatnira.whatsapp_messages m SET status='SENDING',attempts=m.attempts+1,claim_token=$1,dispatch_claim=NULL,
          lease_until=clock_timestamp()+interval '45 seconds' FROM pick WHERE m.id=pick.id
        RETURNING m.id,m.link_id,m.operator_id,m.text,m.attachment,m.inbound_message_id,m.attempts,m.created_at`, [claim]);
      if (!row) return undefined;
      const to = await this.receiver(row);
      if (!to) { await this.cancel(row.id, claim); continue; }
      const ready = row.link_id && row.attachment ? await this.attachments.settle(row.link_id, row.attachment, Date.now() - row.created_at.getTime(), row.attempts) : 'READY';
      if (ready === 'WAIT') { await this.postpone(row.id, claim); continue; }
      const { text } = ready === 'READY' ? row : ready;
      if (ready !== 'READY') await this.db.query('UPDATE sobatnira.whatsapp_messages SET text=$3,attachment=NULL,choices=\'[]\' WHERE id=$1 AND claim_token=$2', [row.id, claim, text]);
      return { id: row.id, claim_token: claim, to, text, reply_to_id: row.inbound_message_id, attachment: ready === 'READY' && !!row.attachment };
    }
  }

  /** The report is still being made; waiting is not a failed attempt. */
  private postpone(id: string, claim: string) {
    return this.db.query(`UPDATE sobatnira.whatsapp_messages SET status='QUEUED',attempts=attempts-1,claim_token=NULL,lease_until=NULL,
      available_at=clock_timestamp()+interval '5 seconds' WHERE id=$1 AND claim_token=$2 AND status='SENDING'`, [id, claim]);
  }

  /** The number, while the receiver still has access. */
  private async receiver(row: Pick<Claimed, 'link_id' | 'operator_id'>) {
    if (row.link_id) return (await this.links.active(row.link_id))?.phone;
    const { rows: [operator] } = await this.db.query<{ phone: string }>(`SELECT o.phone_e164 AS phone FROM operator_contacts o
      WHERE o.id=$1 AND o.active AND ${ACTIVE_OPERATOR_FACTORY_SQL}`, [row.operator_id]);
    return operator?.phone;
  }

  private cancel(id: string, claim: string) {
    return this.db.query(`UPDATE sobatnira.whatsapp_messages SET status='CANCELLED',claim_token=NULL,lease_until=NULL
      WHERE id=$1 AND claim_token=$2 AND status='SENDING' AND dispatch_claim IS NULL`, [id, claim]);
  }

  /** Turns waiting news into one message for the first receiver who may have it now. */
  private async compose(now: Date) {
    // While one news message is on its way the next news waits, so bundling knows when the last one went out.
    const { rows } = await this.db.query<{ link_id: string }>(`SELECT d.link_id FROM sobatnira.whatsapp_deliveries d
      JOIN sobatnira.whatsapp_news n ON n.id=d.news_id WHERE d.message_id IS NULL AND d.dropped_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM sobatnira.whatsapp_messages m WHERE m.link_id=d.link_id
          AND m.kind IN ('NEWS','SUMMARY') AND m.status IN ('QUEUED','SENDING'))
      GROUP BY d.link_id ORDER BY min(n.created_at)`);
    for (const { link_id } of rows) {
      try {
        if (await this.db.transaction(db => this.composeFor(db, link_id, now))) return true;
      } catch (error) {
        // One factory with a problem must not silence the others.
        this.logger.warn(`Kabar WhatsApp belum tersusun: ${error instanceof Error ? error.name : 'Error'}`);
      }
    }
    return false;
  }

  private async composeFor(db: PoolClient, linkId: string, now: Date) {
    const { rows: [locked] } = await db.query('SELECT id FROM sobatnira.whatsapp_links WHERE id=$1 FOR UPDATE SKIP LOCKED', [linkId]);
    if (!locked) return false;
    const { rows: pending } = await db.query<Pending>(`SELECT n.id,n.kind,n.data,n.occurred_at AS "occurredAt"
      FROM sobatnira.whatsapp_deliveries d JOIN sobatnira.whatsapp_news n ON n.id=d.news_id
      WHERE d.link_id=$1 AND d.message_id IS NULL AND d.dropped_at IS NULL ORDER BY n.occurred_at,n.created_at,n.id`, [linkId]);
    const link = await this.links.active(linkId);
    const plan = link ? planDelivery(pending, link, now) : { drop: pending.map(item => item.id), waitUntil: null };
    if (plan.drop.length) {
      await db.query(`UPDATE sobatnira.whatsapp_deliveries SET dropped_at=clock_timestamp() WHERE link_id=$1 AND news_id=ANY($2::uuid[])`,
        [linkId, plan.drop]);
    }
    if (!link || !('ids' in plan) || !pending.length) return false;
    const items = pending.filter(item => plan.ids.includes(item.id));
    const message = await this.enqueue(db, { tenantId: link.tenantId, factoryId: link.factoryId, linkId, ...await this.word(link, items, plan.mode, now) });
    await db.query(`UPDATE sobatnira.whatsapp_deliveries SET message_id=$3 WHERE link_id=$1 AND news_id=ANY($2::uuid[])`, [linkId, plan.ids, message]);
    return true;
  }

  private async word(link: Link, items: Pending[], mode: 'SINGLE' | 'BUNDLE' | 'MISSED' | 'SUMMARY', now: Date) {
    const factories = await this.links.forPhone(link.phone);
    const o = { role: link.role, factoryName: factories.length > 1 ? link.factoryName : undefined };
    const summary = items.find(item => item.kind === 'SUMMARY');
    if (mode === 'SUMMARY' && summary) {
      const status = await this.status.read(link, now);
      return { kind: 'SUMMARY' as const, context: { topic: 'STOCK', codes: status.positions.slice(0, 8).map(item => item.code) },
        text: summaryText(status, { ...o, shift: shiftName(summary.occurredAt), held: items.filter(item => item !== summary),
          done: summary.data.done, noReport: summary.data.noReport }) };
    }
    const codes = [...new Set(items.flatMap(item => item.data.code ?? []))];
    const ids = new Set(items.flatMap(item => item.data.documentId ?? []));
    const documents = items.flatMap(({ data: { code, documentId, note } }) => code || !documentId ? [] : { label: note ?? 'Nota', documentId });
    // Two pieces of news about one kloter are still about that kloter.
    const context = codes.length + documents.length > 1 ? { codes, ...documents.length && { documents } }
      : { code: codes[0], documentId: ids.size === 1 ? [...ids][0] : undefined };
    return { kind: 'NEWS' as const, context, text: mode === 'SINGLE' ? newsText(items[0], o) : bundleText(items, { ...o, missed: mode === 'MISSED' }) };
  }

  async begin(id: string, claim: string) {
    const { rows: [row] } = await this.db.query<Claimed>(`SELECT link_id,operator_id FROM sobatnira.whatsapp_messages
      WHERE id=$1 AND claim_token=$2 AND status='SENDING' AND dispatch_claim IS NULL`, [id, claim]);
    if (!row) return { ready: false };
    if (!await this.receiver(row)) {
      await this.cancel(id, claim);
      return { ready: false };
    }
    const { rowCount } = await this.db.query(`UPDATE sobatnira.whatsapp_messages SET dispatch_claim=$2
      WHERE id=$1 AND claim_token=$2 AND status='SENDING' AND dispatch_claim IS NULL AND lease_until>clock_timestamp()`, [id, claim]);
    return { ready: rowCount === 1 };
  }

  /** RETRY means WhatsApp certainly never got the message, also after begin. */
  async complete(id: string, claim: string, result: { outcome?: unknown; provider_message_id?: unknown }) {
    const { outcome, provider_message_id: receipt } = result;
    if (typeof outcome !== 'string' || !['SENT', 'RETRY', 'CANCELLED', 'UNKNOWN_DELIVERY'].includes(outcome) ||
      (outcome === 'SENT' && (typeof receipt !== 'string' || !receipt.trim() || receipt.length > 255))) {
      throw new BadRequestException('Status pengiriman tidak valid');
    }
    const { rows: [row] } = await this.db.query<{ status: string; link_id: string | null; kind: MessageKind }>(`
      UPDATE sobatnira.whatsapp_messages m SET
        status=CASE WHEN $3='RETRY' THEN CASE WHEN m.attempts>=${LAST_ATTEMPT} THEN 'FAILED' ELSE 'QUEUED' END ELSE $3 END,
        available_at=clock_timestamp()+least(power(4,m.attempts),3600)*interval '1 second',claim_token=NULL,lease_until=NULL,
        dispatch_claim=CASE WHEN $3 IN ('CANCELLED','RETRY') THEN NULL ELSE COALESCE(m.dispatch_claim,CASE WHEN $3='UNKNOWN_DELIVERY' THEN $2::uuid END) END,
        provider_message_id=$4,sent_at=CASE WHEN $3='SENT' THEN clock_timestamp() END
      WHERE m.id=$1 AND ((m.claim_token=$2 AND m.status='SENDING' AND ($3<>'SENT' OR m.dispatch_claim=$2))
        OR (m.dispatch_claim=$2 AND m.status='UNKNOWN_DELIVERY' AND $3='SENT'))
      RETURNING m.status,m.link_id,m.kind`, [id, claim, outcome, outcome === 'SENT' ? receipt : null]);
    if (row?.status === 'SENT' && (row.kind === 'NEWS' || row.kind === 'SUMMARY')) {
      await this.db.query('UPDATE sobatnira.whatsapp_links SET last_news_at=clock_timestamp() WHERE id=$1', [row.link_id]);
    }
    if (row || outcome !== 'SENT') return { acknowledged: !!row };
    const duplicate = await this.db.query(`SELECT 1 FROM sobatnira.whatsapp_messages
      WHERE id=$1 AND dispatch_claim=$2 AND status='SENT' AND provider_message_id=$3`, [id, claim, receipt]);
    return { acknowledged: duplicate.rowCount === 1 };
  }
}
