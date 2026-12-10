import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

type Result = { error?: string; [key: string]: unknown };

@Injectable()
export class PlatformManageRepository {
  constructor(private readonly database: DatabaseService) {}

  private async call(sql: string, values: unknown[]): Promise<Result> {
    const { rows } = await this.database.query<{ result: Result | null }>(`SELECT ${sql} AS result`, values);
    return rows[0].result as Result;
  }

  createTenant(actor: string, key: string, hash: string, name: string, reason: string | null) {
    return this.call('sobatnira.platform_create_tenant($1::uuid,$2::uuid,$3::text,$4::text,$5::text)', [actor, key, hash, name, reason]);
  }

  createFactory(actor: string, key: string, hash: string, tenant: string, name: string, reason: string | null) {
    return this.call('sobatnira.platform_create_factory($1::uuid,$2::uuid,$3::text,$4::uuid,$5::text,$6::text)',
      [actor, key, hash, tenant, name, reason]);
  }

  setTenantActive(actor: string, key: string, hash: string, tenant: string, active: boolean, reason: string | null) {
    return this.call('sobatnira.platform_set_tenant_active($1::uuid,$2::uuid,$3::text,$4::uuid,$5::boolean,$6::text)',
      [actor, key, hash, tenant, active, reason]);
  }

  setFactoryActive(actor: string, key: string, hash: string, factory: string, active: boolean, reason: string | null) {
    return this.call('sobatnira.platform_set_factory_active($1::uuid,$2::uuid,$3::text,$4::uuid,$5::boolean,$6::text)',
      [actor, key, hash, factory, active, reason]);
  }

  lookup(actor: string, key: string, action: string, hash: string): Promise<Result | null> {
    return this.call('sobatnira.platform_request_lookup($1::uuid,$2::uuid,$3::text,$4::text)', [key, actor, action, hash]) as Promise<Result | null>;
  }

  /** Auth user ids for an email; the function returns at most 2 so the caller can detect ambiguity. */
  async findAuthUsers(email: string): Promise<string[]> {
    const { rows } = await this.database.query<{ id: string }>('SELECT id FROM sobatnira.platform_find_auth_user($1::text)', [email]);
    return rows.map((r) => r.id);
  }

  addMember(actor: string, key: string, hash: string, factory: string, user: string, role: string, invited: boolean, reason: string | null) {
    return this.call('sobatnira.platform_add_member($1::uuid,$2::uuid,$3::text,$4::uuid,$5::uuid,$6::text,$7::boolean,$8::text)',
      [actor, key, hash, factory, user, role, invited, reason]);
  }

  setMemberActive(actor: string, key: string, hash: string, factory: string, user: string, active: boolean, reason: string | null) {
    return this.call('sobatnira.platform_set_member_active($1::uuid,$2::uuid,$3::text,$4::uuid,$5::uuid,$6::boolean,$7::text)',
      [actor, key, hash, factory, user, active, reason]);
  }
}
