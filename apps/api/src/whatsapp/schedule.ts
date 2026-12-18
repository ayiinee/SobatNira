import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PoolClient } from 'pg';
import { asFactoryUser, asService } from '../auth/factory-principal';
import { AdaptivePoller } from '../documents/adaptive-poller';
import { Database } from '../documents/database';
import { OLD_NOTE_HOURS, photoReminder } from './copy';
import { nextShiftEnd, shiftEnd, shiftName } from './delivery-plan';
import { FactoryStatus, FactoryStatusReader } from './factory-status';
import { Link, rolesEnabled, WhatsAppLinks } from './links';
import { beside, NewsData, recordNews } from './news';
import { Outbox } from './outbox';
import { Requests } from './requests';

const HOUR = 3_600_000, MINUTE = 60_000;
/** Used while the owner has no target for waiting time. */
const WAITING_HOURS = 12;
/** Cane that waits longer than this without work does not mean the factory is running. */
const RUNNING_HOURS = 72;
const REMIND_BEFORE = HOUR;
/** After a longer stop of the server the last shift end is no longer news. */
const SUMMARY_WITHIN = HOUR;
const UNANSWERED_DAYS = 30;

@Injectable()
export class WhatsAppSchedule implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WhatsAppSchedule.name);
  private poller?: AdaptivePoller;

  constructor(private readonly db: Database, private readonly links: WhatsAppLinks, private readonly status: FactoryStatusReader,
    private readonly outbox: Outbox, private readonly requests: Requests) {}

  onModuleInit() {
    if (!rolesEnabled() || process.env.DOCUMENT_WORKER_ENABLED !== 'true') return;
    this.poller = new AdaptivePoller(async () => { await this.tick(); return false; }, { minMs: MINUTE, maxMs: MINUTE },
      () => this.logger.warn('Jadwal kabar WhatsApp belum dapat diproses.'));
    this.poller.start();
  }

  async onModuleDestroy() { await this.poller?.stop(); }

  async tick(now = new Date()) {
    await asService('adapter', () => this.db.query(`DELETE FROM sobatnira.whatsapp_unanswered
      WHERE created_at<$1::timestamptz-make_interval(days=>${UNANSWERED_DAYS})`, [now]));
    const factories = new Map((await asService('adapter', () => this.links.all())).map(link => [link.factoryId, link]));
    for (const link of factories.values()) {
      try { await this.factory(link, now); }
      catch (error) { this.logger.warn(`Jadwal kabar satu pabrik gagal: ${error instanceof Error ? error.name : 'Error'}`); }
    }
  }

  private async factory(access: Link, now: Date) {
    const status = await this.status.read(access, now);
    await asFactoryUser(access.userId, access.factoryId, () => this.db.transaction(async db => {
      // Two servers never look at one factory at the same time.
      const { rows: [{ locked }] } = await db.query<{ locked: boolean }>('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS locked',
        [`whatsapp-schedule:${access.factoryId}`]);
      if (!locked) return;
      await this.requests.overdue(db, access, now);
      await beside(db, () => this.platformNews(db, access, now));
      await this.oldNotes(db, access, status, now);
      await this.waitingCane(db, access, status, now);
      const reported = await this.missingReport(db, access, status, now);
      await this.summary(db, access, status, now, reported);
    }));
  }

  /** Quota alerts and support access are decided in the database; only the last day is told, so a long outage does not flood the owner. */
  private async platformNews(db: PoolClient, { factoryId }: Link, now: Date) {
    const { rows } = await db.query<{ kind: 'QUOTA' | 'SUPPORT'; dedupe_key: string; data: NewsData; occurred_at: Date }>(
      'SELECT kind,dedupe_key,data,occurred_at FROM sobatnira.whatsapp_platform_news($1,$2)', [factoryId, new Date(now.getTime() - 24 * HOUR)]);
    for (const row of rows) await recordNews(db, { factoryId, kind: row.kind, key: row.dedupe_key, data: row.data, occurredAt: row.occurred_at });
  }

  private async oldNotes(db: PoolClient, { factoryId }: Link, status: FactoryStatus, now: Date) {
    for (const task of status.tasks) {
      const waitHours = (now.getTime() - Date.parse(task.since)) / HOUR;
      if (waitHours < OLD_NOTE_HOURS) continue;
      await recordNews(db, { factoryId, kind: 'NOTE_OLD', key: `${task.documentId}:${task.since}`, occurredAt: now,
        data: { code: task.code, documentId: task.documentId, taskId: task.taskId, note: task.label, waitHours } });
    }
  }

  private async waitingCane(db: PoolClient, { tenantId, factoryId }: Link, status: FactoryStatus, now: Date) {
    const { rows: [target] } = await db.query<{ hours: number }>(`SELECT value::float8 AS hours FROM sobatnira.owner_targets
      WHERE tenant_id=$1 AND factory_id=$2 AND metric='wait_hours'`, [tenantId, factoryId]);
    for (const item of status.positions) {
      if ((item.stage !== 'WAITING' && item.stage !== 'PENDING') || item.waitHours < (target?.hours ?? WAITING_HOURS)) continue;
      await recordNews(db, { factoryId, kind: 'CANE_WAITING', key: (item.documentId ?? item.lotId)!, occurredAt: now, data: { code: item.code,
        documentId: item.documentId ?? undefined, lotId: item.lotId ?? undefined, waitHours: item.waitHours } });
    }
  }

  /** Whether the shift that ended last has no photo of a production page although the factory was running. */
  private async missingReport(db: PoolClient, access: Link, status: FactoryStatus, now: Date) {
    if (!status.positions.some(item => item.stage === 'COOKING' || item.waitHours < RUNNING_HOURS)) return false;
    const tell = (end: Date) => recordNews(db, { factoryId: access.factoryId, kind: 'NO_REPORT', key: end.toISOString(), occurredAt: now,
      data: { note: shiftName(end) } });
    const started = shiftEnd(now), end = nextShiftEnd(now);
    if (end.getTime() - now.getTime() <= REMIND_BEFORE) {
      const seen = await this.photos(db, access, started, now);
      if (!seen.some(item => item.page)) {
        if (!seen.length) await tell(end);
        for (const { operator } of seen) await this.remind(db, access, operator, end);
      }
    }
    if (now.getTime() - started.getTime() >= SUMMARY_WITHIN) return false;
    const before = shiftEnd(new Date(started.getTime() - 1));
    if ((await this.photos(db, access, before, started)).some(item => item.page)) return false;
    await tell(started);
    return true;
  }

  /** Operators who sent any photo in this time, and whether one of theirs is a production page or not read yet. */
  private async photos(db: PoolClient, { factoryId }: Link, from: Date, before: Date) {
    return (await db.query<{ operator: string; page: boolean }>(`SELECT m.operator_id AS operator,
        bool_or(d.document_type IN ('PRODUCTION_NOTE','UNKNOWN')) AS page
      FROM whatsapp_inbound_messages m JOIN document_submissions s ON s.inbound_message_id=m.id JOIN source_documents d ON d.id=s.document_id
      WHERE d.factory_id=$1 AND (m.event->>'provider_timestamp')::timestamptz>=$2 AND (m.event->>'provider_timestamp')::timestamptz<$3
      GROUP BY m.operator_id`, [factoryId, from, before])).rows;
  }

  private async remind(db: PoolClient, { tenantId, factoryId }: Link, operatorId: string, end: Date) {
    const context = { shift: end.toISOString() };
    const { rows } = await db.query(`SELECT 1 FROM sobatnira.whatsapp_messages
      WHERE factory_id=$1 AND operator_id=$2 AND kind='OPERATOR_REMINDER' AND context=$3::jsonb`, [factoryId, operatorId, JSON.stringify(context)]);
    if (rows.length) return;
    await this.outbox.enqueue(db, { tenantId, factoryId, operatorId, kind: 'OPERATOR_REMINDER', context, text: photoReminder(shiftName(end), end) });
  }

  private async summary(db: PoolClient, { factoryId }: Link, status: FactoryStatus, now: Date, noReport: boolean) {
    const end = shiftEnd(now);
    if (now.getTime() - end.getTime() >= SUMMARY_WITHIN) return;
    const { rows: news } = await db.query<{ kind: string; code: string | null }>(`SELECT kind,data->>'code' AS code FROM sobatnira.whatsapp_news
      WHERE factory_id=$1 AND kind NOT IN ('SUMMARY','QUOTA','SUPPORT') AND occurred_at>$2 AND occurred_at<=$3 ORDER BY occurred_at`,
    [factoryId, shiftEnd(new Date(end.getTime() - 1)), end]);
    if (!news.length && !status.positions.length && !status.tasks.length && !status.unmilled.lots && !status.milled24h.lots) return;
    await recordNews(db, { factoryId, kind: 'SUMMARY', key: end.toISOString(), occurredAt: end,
      data: { done: [...new Set(news.flatMap(item => item.kind === 'LOT_DONE' && item.code ? item.code : []))], noReport } });
  }
}
