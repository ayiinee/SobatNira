import { BadRequestException, ForbiddenException, Injectable, Logger, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { GoogleAuth } from 'google-auth-library';
import { PoolClient } from 'pg';
import { AdaptivePoller } from './adaptive-poller';
import { requireUuid } from './contracts';
import { Database } from './database';
import { ACTIVE_REVIEW_ACCESS_SQL } from './production-access';
import { asService } from '../auth/factory-principal';

const scope = 'https://www.googleapis.com/auth/firebase.messaging';
type Delivery = { installation_id: string; user_id: string; task_id: string; claim_id: string; registration_id: string };
type Outcome = 'RETRY' | 'FAILED' | 'UNREGISTERED' | 'UNKNOWN_DELIVERY' | { receipt: string };

function pushProject() {
  const project = process.env.ANDROID_REVIEW_PUSH_PROJECT_ID;
  return process.env.ANDROID_REVIEW_PUSH_ENABLED === 'true' && project && /^[a-z][a-z0-9-]{5,29}$/.test(project)
    ? project : undefined;
}

export async function enqueueReviewPush(db: PoolClient, task: string, factory: string) {
  if (!pushProject()) return;
  await db.query(`INSERT INTO review_push_deliveries (installation_id,user_id,task_id,registration_id)
    SELECT i.installation_id,n.user_id,n.task_id,i.registration_id
    FROM admin_review_notifications n JOIN review_push_installations i ON i.user_id=n.user_id AND i.factory_id=$2
    JOIN review_memberships a ON a.user_id=n.user_id AND a.factory_id=i.factory_id AND a.active AND a.role='ADMIN'
      AND ${ACTIVE_REVIEW_ACCESS_SQL}
    WHERE n.task_id=$1 AND i.refreshed_at > now()-interval '30 days' ON CONFLICT DO NOTHING`, [task, factory]);
}

function requireInstallation(input: unknown) {
  if (typeof input !== 'string' || !/^[\w-]{22}$/.test(input)) throw new BadRequestException('Instalasi Android tidak valid.');
  return input;
}

@Injectable()
export class ReviewPush implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReviewPush.name);
  private readonly google = new GoogleAuth({ scopes: [scope] });
  private poller?: AdaptivePoller;

  constructor(private readonly db: Database) {}

  onModuleInit() {
    if (!pushProject() || process.env.DOCUMENT_WORKER_ENABLED !== 'true') return;
    this.poller = new AdaptivePoller(() => this.processOne(), { minMs: 2_000, maxMs: 10_000 },
      () => this.logger.warn('Antrean push Android belum dapat diproses.'));
    this.poller.start();
  }

  async onModuleDestroy() { await this.poller?.stop(); }

  async register(user: string, input: unknown, factoryInput: unknown) {
    if (!pushProject()) throw new ServiceUnavailableException('Push Android belum tersedia.');
    const installation = requireInstallation(input);
    const factory = requireUuid(factoryInput);
    const { rowCount } = await this.db.query(`INSERT INTO review_push_installations AS i
      (installation_id,user_id,factory_id,registration_id)
      SELECT $1,a.user_id,a.factory_id,$4 FROM review_memberships a
      WHERE a.user_id=$2 AND a.factory_id=$3 AND a.active AND a.role='ADMIN' AND ${ACTIVE_REVIEW_ACCESS_SQL}
      ON CONFLICT (installation_id) DO UPDATE SET user_id=excluded.user_id,factory_id=excluded.factory_id,
        registration_id=CASE WHEN (i.user_id,i.factory_id)=(excluded.user_id,excluded.factory_id)
          THEN i.registration_id ELSE excluded.registration_id END,refreshed_at=now()`, [installation, user, factory, randomUUID()]);
    if (!rowCount) throw new ForbiddenException('Akses admin pada pabrik ini diperlukan.');
    return { acknowledged: true };
  }

  async revoke(user: string, input: unknown) {
    await this.db.query('SELECT review_push_revoke($1,$2)', [requireInstallation(input), user]);
    return { acknowledged: true };
  }

  processOne() { return asService('push',()=>this.processDelivery()); }

  private async processDelivery() {
    const project = pushProject();
    if (!project) return false;
    const { rows: [delivery] } = await this.db.query<Delivery>('SELECT * FROM review_push_claim($1)', [randomUUID()]);
    if (!delivery) return false;
    const { installation_id, user_id, task_id, claim_id, registration_id } = delivery;
    const args = [installation_id, user_id, task_id, registration_id, claim_id];
    const { rows: [marker] } = await this.db.query<{ eligible: boolean }>(
      'SELECT review_push_begin($1,$2,$3,$4,$5) AS eligible',args);
    const outcome = marker.eligible ? await this.send(project, delivery) : 'SKIPPED';
    const receipt = typeof outcome === 'object' ? outcome.receipt : null;
    await this.db.query('SELECT review_push_finish($1,$2,$3,$4,$5,$6,$7)',
      [...args, typeof outcome === 'object' ? 'SENT' : outcome, receipt]);
    return true;
  }

  async send(project: string, delivery: Delivery): Promise<Outcome> {
    const client = await this.google.getClient().catch(() => undefined);
    if (!client) return 'RETRY';
    try {
      const response = await client.request<{ name?: string; error?: { details?: Array<{ errorCode?: string }> } }>({
        url: `https://fcm.googleapis.com/v1/projects/${project}/messages:send`,
        method: 'POST', timeout: 8_000, retry: false, maxRedirects: 0, validateStatus: () => true,
        data: { message: { fid: delivery.installation_id, data: { screen: 'review' },
          notification: { title: 'SobatNira', body: 'Ada pekerjaan baru untuk ditinjau.' },
          android: { ttl: '900s', priority: 'HIGH', notification: { tag: 'sobatnira-review', visibility: 'PRIVATE' } } } },
      });
      if (response.status >= 200 && response.status < 300) {
        const name = response.data?.name;
        return typeof name === 'string' && name.trim() && name.length<=255 ? {receipt:name} : 'UNKNOWN_DELIVERY';
      }
      if (response.data?.error?.details?.some((detail) => detail.errorCode === 'UNREGISTERED')) return 'UNREGISTERED';
      if (response.status === 429) return 'RETRY';
      return response.status === 408 || response.status >= 500 ? 'UNKNOWN_DELIVERY' : 'FAILED';
    } catch {
      return 'UNKNOWN_DELIVERY';
    }
  }
}
