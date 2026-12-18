import { createHash } from 'node:crypto';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { asService } from '../auth/factory-principal';
import { UUID_PATTERN } from '../auth/auth.types';
import { DatabaseService } from '../database/database.service';
import { MediaStorage } from '../documents/media';
import { formats } from '../production/report-formats';
import { REPORT_IDEMPOTENCY_HOURS, REPORT_RETENTION_HOURS, RETENTION_POLICY_VERSION } from './retention-policy';

export const lockRetentionTenant = "SELECT pg_advisory_xact_lock(hashtextextended('sobatnira:retention:'||$1::uuid::text,0))";
export const reportHold = `EXISTS (SELECT 1 FROM sobatnira.retention_holds h
  WHERE h.tenant_id=r.tenant_id AND (h.factory_id IS NULL OR h.factory_id=r.factory_id) AND h.released_at IS NULL)`;
export const reportContentDue = `r.retention_started_at IS NOT NULL AND r.finished_at IS NOT NULL
  AND r.status IN ('READY','FAILED') AND r.content_purged_at IS NULL
  AND r.finished_at <= clock_timestamp() - make_interval(hours => ${REPORT_RETENTION_HOURS})`;

@Injectable()
export class ReportRetention implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReportRetention.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;

  constructor(private readonly db: DatabaseService, private readonly storage: MediaStorage) {}

  onModuleInit() {
    if (process.env.RETENTION_REPORT_PURGE_ENABLED !== 'true') return;
    const tenant = process.env.RETENTION_PILOT_TENANT_ID;
    if (!tenant || !UUID_PATTERN.test(tenant)) {
      this.logger.warn('Retensi ekspor dinonaktifkan karena tenant pilot belum ditentukan.');
      return;
    }
    this.timer = setInterval(() => {
      this.running ??= this.run(tenant).catch(() => {
        this.logger.warn({ event: 'report_retention_tick_failed' });
      }).finally(() => { this.running = undefined; });
    }, 60_000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.running;
  }

  private async run(tenant: string) {
    const purged = await this.purgeOne(tenant);
    if (purged) this.logger.log({ event: 'report_content_purged', policyVersion: RETENTION_POLICY_VERSION });
    await asService('export', () => this.db.transaction(async tx => {
      const { rows: [job] } = await tx.query<{ id: string }>(`SELECT id FROM sobatnira.report_exports r
        WHERE r.tenant_id=$1 AND r.content_purged_at IS NOT NULL AND NOT ${reportHold}
          AND r.finished_at <= clock_timestamp() - make_interval(hours => ${REPORT_IDEMPOTENCY_HOURS})
        ORDER BY r.finished_at,r.id FOR UPDATE SKIP LOCKED LIMIT 1`, [tenant]);
      if (job) await tx.query('SELECT sobatnira.retention_forget_report($1)', [job.id]);
    }));
  }

  purgeOne(tenant: string) {
    return asService('export', async () => {
      let claimed: string | undefined;
      try {
        return await this.db.transaction(async tx => {
          const { rows: [candidate] } = await tx.query<{ id: string }>(`SELECT r.id
            FROM sobatnira.report_exports r WHERE r.tenant_id=$1 AND ${reportContentDue}
              AND NOT ${reportHold}
              AND (r.retention_retry_at IS NULL OR r.retention_retry_at<=clock_timestamp())
              AND NOT EXISTS (SELECT 1 FROM sobatnira.report_export_notices n WHERE n.report_id=r.id
                AND n.status='PROCESSING' AND n.lease_until>clock_timestamp())
            ORDER BY r.finished_at,r.id FOR UPDATE SKIP LOCKED LIMIT 1`, [tenant]);
          if (!candidate) return false;
          claimed = candidate.id;
          await tx.query(lockRetentionTenant, [tenant]);
          const { rows: [job] } = await tx.query<{ factory_id: string; artifacts: Record<string, { key?: string }> | null }>(
            `SELECT r.factory_id,r.artifacts FROM sobatnira.report_exports r
              WHERE r.id=$1 AND ${reportContentDue} AND NOT ${reportHold}`, [claimed]);
          if (!job) return false;

          // A dispatch lease may have been acquired after the initial candidate selection.
          const { rows: [notice] } = await tx.query<{ status: string; active: boolean }>(
            `SELECT status, coalesce(lease_until>clock_timestamp(), false) AS active
              FROM sobatnira.report_export_notices WHERE report_id=$1 FOR UPDATE`, [claimed]);
          if (notice?.status === 'PROCESSING' && notice.active) return false;
          const keys = formats.map(format => createHash('sha256').update(`${claimed}:${format}`).digest('hex'));
          if (Object.values(job.artifacts ?? {}).some(artifact => !artifact?.key || !keys.includes(artifact.key))) {
            throw new Error('Report artifact identity requires review');
          }
          for (const key of keys) await this.storage.removeReport(key);
          if (notice) await tx.query(`UPDATE sobatnira.report_export_notices SET
            status=CASE WHEN status='QUEUED' THEN 'FAILED' WHEN status='PROCESSING' AND
              (dispatch_claim IS NOT NULL OR dispatch_protocol=1) THEN 'UNKNOWN_DELIVERY'
              WHEN status='PROCESSING' THEN 'FAILED' ELSE status END,
            dispatch_claim=CASE WHEN status='PROCESSING' AND dispatch_protocol=1
              THEN coalesce(dispatch_claim,claim_token) ELSE dispatch_claim END,
            claim_token=NULL,lease_until=NULL WHERE report_id=$1 AND status IN ('QUEUED','PROCESSING')`, [claimed]);
          await tx.query(`UPDATE sobatnira.report_exports SET delivery_target=NULL,
            snapshot=jsonb_strip_nulls(jsonb_build_object('from',snapshot->'from','before',snapshot->'before',
              'synthetic',snapshot->'synthetic')),
            artifacts=CASE WHEN status='READY' THEN '{}'::jsonb END,
            content_purged_at=clock_timestamp(),retention_retry_at=NULL WHERE id=$1`, [claimed]);
          await tx.query(`INSERT INTO sobatnira.retention_purge_events(resource_id,category,tenant_id,factory_id,policy_version)
            VALUES ($1,'report',$2,$3,$4) ON CONFLICT DO NOTHING`,
          [claimed, tenant, job.factory_id, RETENTION_POLICY_VERSION]);
          return true;
        });
      } catch (error) {
        if (claimed) await this.db.query(`UPDATE sobatnira.report_exports SET retention_retry_at=clock_timestamp()+interval '15 minutes'
          WHERE tenant_id=$1 AND id=$2 AND content_purged_at IS NULL`, [tenant, claimed]).catch(() => {});
        throw error;
      }
    });
  }
}
