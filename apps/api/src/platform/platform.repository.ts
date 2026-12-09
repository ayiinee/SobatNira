import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { ACTIVE_ACCESS_SQL } from '../auth/access.sql';
import { PlatformAccess, PlatformAuditEvent } from './platform.types';

// No cache: a deactivated platform admin or a newly added factory membership applies immediately.
// A platform admin must not also hold an active factory membership (same "active" as ACTIVE_ACCESS_SQL).
@Injectable()
export class PlatformRepository {
  constructor(private readonly database: DatabaseService) {}

  async findPlatformAccess(userId: string): Promise<PlatformAccess | undefined> {
    const result = await this.database.query<PlatformAccess>(`
      SELECT pa.user_id AS "userId", pa.role
      FROM sobatnira.platform_admins pa
      WHERE pa.user_id = $1::uuid AND pa.is_active
        AND NOT EXISTS (SELECT 1 FROM (${ACTIVE_ACCESS_SQL}) active_access)`, [userId]);
    return result.rows[0];
  }

  async recordAudit(event: PlatformAuditEvent): Promise<void> {
    await this.database.query(`
      INSERT INTO sobatnira.platform_audit_events
        (actor_user_id, action, target_tenant_id, target_factory_id, reason, metadata)
      VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [event.actorUserId, event.action, event.targetTenantId ?? null, event.targetFactoryId ?? null,
      event.reason ?? null, JSON.stringify(event.metadata ?? {})]);
  }
}
