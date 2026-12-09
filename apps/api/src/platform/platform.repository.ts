import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { PlatformAccess, PlatformAuditEvent } from './platform.types';

// No cache: a deactivated platform admin or a newly added factory membership applies immediately.
// Both paths go through SECURITY DEFINER functions (migration 047) so the runtime role needs no table grant.
@Injectable()
export class PlatformRepository {
  constructor(private readonly database: DatabaseService) {}

  async findPlatformAccess(userId: string): Promise<PlatformAccess | undefined> {
    const result = await this.database.query<PlatformAccess>(
      'SELECT "userId", role FROM sobatnira.platform_access($1::uuid)', [userId]);
    return result.rows[0];
  }

  async recordAudit(event: PlatformAuditEvent): Promise<void> {
    await this.database.query(
      'SELECT sobatnira.record_platform_audit($1::uuid, $2::text, $3::uuid, $4::uuid, $5::text, $6::jsonb)',
      [event.actorUserId, event.action, event.targetTenantId ?? null, event.targetFactoryId ?? null,
        event.reason ?? null, JSON.stringify(event.metadata ?? {})]);
  }
}
