import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { AuditEntry, FactoryUser, Tenant } from './platform.types';

const iso = (value: Date | null): string | null => (value ? value.toISOString() : null);

// Each list method asks the SQL function for limit+1 rows; the extra row only signals a next page.
// created_at is read back as text because a JS Date would drop microseconds and corrupt the keyset cursor.
@Injectable()
export class PlatformReadRepository {
  constructor(private readonly database: DatabaseService) {}

  async tenants(cursor: string[] | null, limit: number): Promise<{ items: Tenant[]; nextCursor: string[] | null }> {
    const { rows } = await this.database.query<TenantRow & { cursor_created: string }>(
      `SELECT *, created_at::text AS cursor_created
       FROM sobatnira.platform_tenants($1::timestamptz, $2::uuid, $3::int)`,
      [cursor?.[0] ?? null, cursor?.[1] ?? null, limit + 1]);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return { items: page.map(toTenant),
      nextCursor: rows.length > limit && last ? [last.cursor_created, last.id] : null };
  }

  async tenant(id: string): Promise<(Tenant & { memberCount: number }) | undefined> {
    const { rows } = await this.database.query<TenantRow & { member_count: number }>(
      'SELECT * FROM sobatnira.platform_tenant($1::uuid)', [id]);
    return rows[0] && { ...toTenant(rows[0]), memberCount: rows[0].member_count };
  }

  async factoryUsers(factoryId: string): Promise<FactoryUser[]> {
    const { rows } = await this.database.query<{
      kind: 'member' | 'operator'; user_id: string; display: string; role: string; is_active: boolean;
      review_active: boolean | null; last_activity_at: Date | null; mismatch: boolean;
    }>('SELECT * FROM sobatnira.platform_factory_users($1::uuid)', [factoryId]);
    return rows.map((r) => ({ kind: r.kind, id: r.user_id, display: r.display, role: r.role,
      isActive: r.is_active, reviewActive: r.review_active, lastActivityAt: iso(r.last_activity_at),
      mismatch: r.mismatch }));
  }

  async adoption(range: { from: Date; to: Date }): Promise<Record<string, unknown>> {
    const { rows } = await this.database.query<{ result: Record<string, unknown> }>(
      'SELECT sobatnira.platform_adoption($1::timestamptz, $2::timestamptz) AS result', [range.from, range.to]);
    return rows[0].result;
  }

  async aiQuality(range: { from: Date; to: Date }, documentType: string | null): Promise<Record<string, unknown>> {
    const { rows } = await this.database.query<{ result: Record<string, unknown> }>(
      'SELECT sobatnira.platform_ai_quality($1::timestamptz, $2::timestamptz, $3::text) AS result',
      [range.from, range.to, documentType]);
    return rows[0].result;
  }

  async queues(): Promise<Record<string, unknown>> {
    const { rows } = await this.database.query<{ result: Record<string, unknown> }>(
      'SELECT sobatnira.platform_queues() AS result', []);
    return rows[0].result;
  }

  async audit(input: { tenantId?: string; from: Date; to: Date; beforeId?: string; limit: number }):
    Promise<{ items: AuditEntry[]; nextCursor: string[] | null }> {
    const { rows } = await this.database.query<{
      id: string; actor_email: string | null; action: string; target_tenant_id: string | null;
      target_factory_id: string | null; reason: string | null; metadata: Record<string, unknown>; created_at: Date;
    }>('SELECT * FROM sobatnira.platform_audit($1::uuid, $2::timestamptz, $3::timestamptz, $4::bigint, $5::int)',
      [input.tenantId ?? null, input.from, input.to, input.beforeId ?? null, input.limit + 1]);
    const page = rows.slice(0, input.limit);
    const last = page[page.length - 1];
    return { items: page.map((r) => ({ id: String(r.id), actorEmail: r.actor_email, action: r.action,
      targetTenantId: r.target_tenant_id, targetFactoryId: r.target_factory_id, reason: r.reason,
      metadata: r.metadata, createdAt: r.created_at.toISOString() })),
    nextCursor: rows.length > input.limit && last ? [String(last.id)] : null };
  }
}

interface TenantRow {
  id: string; name: string; is_active: boolean; created_at: Date;
  factories: Tenant['factories']; last_approved_at: Date | null;
}

const toTenant = (r: TenantRow): Tenant => ({ id: r.id, name: r.name, isActive: r.is_active,
  createdAt: r.created_at.toISOString(), lastApprovedAt: iso(r.last_approved_at), factories: r.factories });
