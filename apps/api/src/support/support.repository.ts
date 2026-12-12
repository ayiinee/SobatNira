import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

type Result = { error?: string; [key: string]: unknown };
export interface SupportOpen { tenantId: string; factoryId: string; ownerId: string; grantId: string; expiresAt: string }
export type SupportDuration = '24h' | '7d';

@Injectable()
export class SupportRepository {
  constructor(private readonly database: DatabaseService) {}

  private async call<T = Result>(sql: string, values: unknown[]): Promise<T> {
    const { rows } = await this.database.query<{ result: T }>(`SELECT ${sql} AS result`, values);
    return rows[0].result;
  }

  /** Checks the active grant and records support.view; null means no access (nothing recorded). */
  open(actor: string, factory: string, source: string, ref: string | null) {
    return this.call<SupportOpen | null>('sobatnira.support_open($1::uuid,$2::uuid,$3::text,$4::text)', [actor, factory, source, ref]);
  }

  status(factory: string) {
    return this.call('sobatnira.platform_support_status($1::uuid)', [factory]);
  }

  request(actor: string, key: string, hash: string, factory: string, reason: string) {
    return this.call('sobatnira.platform_support_request($1::uuid,$2::uuid,$3::text,$4::uuid,$5::text)', [actor, key, hash, factory, reason]);
  }

  ownerState(owner: string, tenant: string, factory: string) {
    return this.call('sobatnira.support_owner_state($1::uuid,$2::uuid,$3::uuid)', [owner, tenant, factory]);
  }

  ownerHistory(owner: string, tenant: string, factory: string) {
    return this.call('sobatnira.support_owner_history($1::uuid,$2::uuid,$3::uuid)', [owner, tenant, factory]);
  }

  grant(owner: string, tenant: string, factory: string, duration: SupportDuration, request: string | null) {
    return this.call('sobatnira.support_owner_grant($1::uuid,$2::uuid,$3::uuid,$4::text,$5::uuid)', [owner, tenant, factory, duration, request]);
  }

  revoke(owner: string, tenant: string, factory: string, grant: string) {
    return this.call('sobatnira.support_owner_revoke($1::uuid,$2::uuid,$3::uuid,$4::uuid)', [owner, tenant, factory, grant]);
  }

  reject(owner: string, tenant: string, factory: string, request: string) {
    return this.call('sobatnira.support_owner_reject($1::uuid,$2::uuid,$3::uuid,$4::uuid)', [owner, tenant, factory, request]);
  }
}
