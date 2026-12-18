import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { UUID_PATTERN } from '../auth/auth.types';
import { asService } from '../auth/factory-principal';
import { DatabaseService } from '../database/database.service';
import { MediaStorage } from '../documents/media';
import { lockRetentionTenant } from './report-retention';

const eligible = `u.attached_asset_id IS NULL AND u.last_attempt_at <= clock_timestamp()-interval '168 hours'
  AND NOT EXISTS (SELECT 1 FROM public.media_assets a WHERE a.object_key=u.object_key)
  AND NOT EXISTS (SELECT 1 FROM sobatnira.retention_holds h WHERE h.tenant_id=f.tenant_id
    AND (h.factory_id IS NULL OR h.factory_id=f.id) AND h.released_at IS NULL)`;

@Injectable()
export class OrphanRetention implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OrphanRetention.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<unknown>;

  constructor(private readonly db: DatabaseService, private readonly media: MediaStorage) {}

  onModuleInit() {
    const tenant = process.env.RETENTION_PILOT_TENANT_ID;
    if (!tenant || !UUID_PATTERN.test(tenant) || process.env.RETENTION_ORPHAN_PURGE_ENABLED !== 'true') return;
    this.timer = setInterval(() => {
      this.running ??= this.processOne(tenant).then(state => {
        if (state) this.logger.log({ event: 'orphan_retention', state });
      }).catch(() => this.logger.warn({ event: 'orphan_retention_tick_failed' }))
        .finally(() => { this.running = undefined; });
    }, 60_000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.running;
  }

  processOne(tenant: string) {
    return asService('reconcile', () => this.db.transaction(async tx => {
      const { rows: [next] } = await tx.query<{ object_key: string }>(`SELECT u.object_key
        FROM public.media_uploads u JOIN sobatnira.factories f ON f.id=u.factory_id
        LEFT JOIN sobatnira.retention_orphan_marks m ON m.object_key=u.object_key
        WHERE f.tenant_id=$1 AND ${eligible} AND (m.object_key IS NULL OR
          m.last_attempt_at<>u.last_attempt_at OR (m.purged_at IS NULL AND m.marked_at<=clock_timestamp()-interval '48 hours'))
        ORDER BY u.last_attempt_at,u.object_key LIMIT 1`, [tenant]);
      if (!next) return;
      const key = next.object_key;
      // Upload preparation and attachment take this same lock before updating a manifest.
      const { rows: [lock] } = await tx.query<{ acquired: boolean }>(
        "SELECT pg_try_advisory_xact_lock(hashtextextended('sobatnira:media:'||$1,0)) AS acquired", [key]);
      if (!lock.acquired) return;
      await tx.query(lockRetentionTenant, [tenant]);

      const { rows: [candidate] } = await tx.query<{
        factory_id: string; last_attempt_at: string; modified_at: Date | null; etag: string | null;
        ready: boolean; safe_before: Date;
      }>(`SELECT f.id AS factory_id,u.last_attempt_at::text,m.modified_at,m.etag,
          coalesce(m.purged_at IS NULL AND m.last_attempt_at=u.last_attempt_at
            AND m.marked_at<=clock_timestamp()-interval '48 hours',false) AS ready,
          clock_timestamp()-interval '168 hours' AS safe_before
        FROM public.media_uploads u JOIN sobatnira.factories f ON f.id=u.factory_id
        LEFT JOIN sobatnira.retention_orphan_marks m ON m.object_key=u.object_key
        WHERE u.object_key=$1 AND f.tenant_id=$2 AND ${eligible}
          AND NOT (m.purged_at IS NOT NULL AND m.last_attempt_at=u.last_attempt_at)`, [key, tenant]);
      if (!candidate) return;
      const source = await this.media.originalIdentity(key);
      if (!source) {
        await tx.query(`INSERT INTO sobatnira.retention_orphan_marks(object_key,tenant_id,factory_id,last_attempt_at,modified_at,purged_at)
          VALUES ($1,$2,$3,$4,$4,clock_timestamp()) ON CONFLICT (object_key) DO UPDATE
          SET last_attempt_at=excluded.last_attempt_at,purged_at=excluded.purged_at`,
        [key, tenant, candidate.factory_id, candidate.last_attempt_at]);
        return 'absent';
      }
      if (source.modified > candidate.safe_before || !candidate.ready ||
        candidate.modified_at?.getTime() !== source.modified.getTime() || candidate.etag !== source.etag) {
        await tx.query(`INSERT INTO sobatnira.retention_orphan_marks
          (object_key,tenant_id,factory_id,last_attempt_at,modified_at,etag)
          VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (object_key) DO UPDATE
          SET last_attempt_at=excluded.last_attempt_at,modified_at=excluded.modified_at,etag=excluded.etag,
            marked_at=greatest(clock_timestamp(),excluded.modified_at+interval '120 hours'),purged_at=NULL`,
        [key, tenant, candidate.factory_id, candidate.last_attempt_at, source.modified, source.etag]);
        return 'marked';
      }
      if (!await this.media.removeOldOriginal(key, candidate.safe_before, source)) return 'changed';
      await tx.query('UPDATE sobatnira.retention_orphan_marks SET purged_at=clock_timestamp() WHERE object_key=$1', [key]);
      return 'purged';
    }));
  }
}
