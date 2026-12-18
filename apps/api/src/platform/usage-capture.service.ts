import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { asService } from '../auth/factory-principal';
import { DatabaseService } from '../database/database.service';

const TEN_MINUTES = 600_000;
const JAKARTA_OFFSET = 7 * 3_600_000;

/** First day of every Jakarta month from `since` to now; backfill (no since) covers only the current month. */
export function quotaMonths(since: Date | null, now = new Date()): string[] {
  const at = (d: Date) => { const j = new Date(d.getTime() + JAKARTA_OFFSET); return j.getUTCFullYear() * 12 + j.getUTCMonth(); };
  const last = at(now);
  const months: string[] = [];
  for (let m = since ? at(since) : last; m <= last; m++) {
    months.push(`${Math.floor(m / 12)}-${String(m % 12 + 1).padStart(2, '0')}-01`);
  }
  return months;
}

@Injectable()
export class UsageCaptureService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(UsageCaptureService.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<unknown>;

  constructor(private readonly db: DatabaseService) {}

  onModuleInit() {
    if (process.env.USAGE_CAPTURE_ENABLED !== 'true') return;
    const run = () => { this.running ??= this.tick().finally(() => { this.running = undefined; }); };
    run();
    this.timer = setInterval(run, TEN_MINUTES);
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.running;
  }

  /** Never throws: failures are logged and return null. */
  async tick(): Promise<{ captured: number; rolledUp: number } | null> {
    try {
      const result = await asService('reconcile', () => this.db.transaction(async tx => {
        // Window reaches back from the last recorded event, so a job outage of any length loses nothing;
        // an empty table gives NULL since = first-run backfill of all history.
        const { rows: [{ since }] } = await tx.query<{ since: Date | null }>(
          `SELECT max(created_at) - interval '2 days' AS since FROM sobatnira.usage_events`, []);
        const { rows: [c] } = await tx.query<{ n: number }>(
          'SELECT sobatnira.platform_usage_capture($1::timestamptz) AS n', [since]);
        const { rows: [r] } = await tx.query<{ n: number }>(
          'SELECT sobatnira.platform_usage_rollup($1::timestamptz) AS n', [since]);
        return { captured: Number(c.n), rolledUp: Number(r.n), since };
      }));
      // Separate transaction: a failing evaluation must not undo the capture above.
      try {
        await this.db.transaction(async tx => {
          for (const month of quotaMonths(result.since)) await tx.query('SELECT sobatnira.platform_quota_evaluate($1::date) AS n', [month]);
        });
      } catch (error) {
        const { code, message } = error as { code?: string; message?: string };
        this.logger.warn({ event: 'usage_capture_failed', code, message });
      }
      const { since: _since, ...counts } = result;
      if (counts.captured > 0) this.logger.log({ event: 'usage_capture', ...counts });
      return counts;
    } catch (error) {
      const { code, message } = error as { code?: string; message?: string };
      this.logger.warn({ event: 'usage_capture_failed', code, message });
      return null;
    }
  }
}
