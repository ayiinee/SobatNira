import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

type Result = { error?: string; [key: string]: unknown };

// numeric(18,2) comes back from pg as a string already; this also covers a number and keeps 2 decimals.
export const money = (v: unknown): string => (typeof v === 'string' && /^\d+\.\d{2}$/.test(v) ? v : Number(v).toFixed(2));
const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

@Injectable()
export class PlatformPlansRepository {
  constructor(private readonly database: DatabaseService) {}

  private async call(sql: string, values: unknown[]): Promise<Result> {
    const { rows } = await this.database.query<{ result: Result | null }>(`SELECT ${sql} AS result`, values);
    return rows[0].result as Result;
  }

  async plans() {
    const { rows } = await this.database.query<{ id: string; code: string; name: string; note_quota: number; ai_report_quota: number;
      monthly_price: string; overage_note_price: string; is_active: boolean }>(
      'SELECT id, code, name, note_quota, ai_report_quota, monthly_price, overage_note_price, is_active FROM sobatnira.platform_plans()', []);
    return rows.map((r) => ({ id: r.id, code: r.code, name: r.name, noteQuota: r.note_quota, aiReportQuota: r.ai_report_quota,
      monthlyPrice: money(r.monthly_price), overageNotePrice: money(r.overage_note_price), isActive: r.is_active }));
  }

  savePlan(actor: string, key: string, hash: string, id: string | null, p: { code: string; name: string; noteQuota: number;
    aiReportQuota: number; monthlyPrice: string; overageNotePrice: string; isActive: boolean }, reason: string | null) {
    return this.call('sobatnira.platform_save_plan($1::uuid,$2::uuid,$3::text,$4::uuid,$5::text,$6::text,$7::int,$8::int,$9::numeric,$10::numeric,$11::boolean,$12::text)',
      [actor, key, hash, id, p.code, p.name, p.noteQuota, p.aiReportQuota, p.monthlyPrice, p.overageNotePrice, p.isActive, reason]);
  }

  subscribe(actor: string, key: string, hash: string, factory: string, plan: string, status: string, startsOn: string, endsOn: string | null, reason: string | null) {
    return this.call('sobatnira.platform_subscribe_factory($1::uuid,$2::uuid,$3::text,$4::uuid,$5::uuid,$6::text,$7::date,$8::date,$9::text)',
      [actor, key, hash, factory, plan, status, startsOn, endsOn, reason]);
  }

  async quota(month: string): Promise<{ items: unknown[] }> {
    const { rows } = await this.database.query<{ result: { items: unknown[] } }>('SELECT sobatnira.platform_quota($1::date) AS result', [month]);
    return rows[0].result;
  }

  async invoices(month: string | null, tenant: string | null) {
    const { rows } = await this.database.query<{ id: string; number: string; tenant_id: string; tenant_name: string; factory_id: string;
      factory_name: string; period: string; amount: string; status: string; issued_at: Date | null; paid_at: Date | null;
      note: string | null; created_at: Date; updated_at: Date }>(
      `SELECT id, number, tenant_id, tenant_name, factory_id, factory_name, period::text AS period, amount, status, issued_at,
         paid_at, note, created_at, updated_at FROM sobatnira.platform_invoices($1::date, $2::uuid)`, [month, tenant]);
    return rows.map((r) => ({ id: r.id, number: r.number, tenantId: r.tenant_id, tenantName: r.tenant_name, factoryId: r.factory_id,
      factoryName: r.factory_name, period: r.period, amount: money(r.amount), status: r.status, issuedAt: iso(r.issued_at),
      paidAt: iso(r.paid_at), note: r.note, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at) }));
  }

  createInvoice(actor: string, key: string, hash: string, factory: string, period: string, amount: string, note: string | null, reason: string | null) {
    return this.call('sobatnira.platform_create_invoice($1::uuid,$2::uuid,$3::text,$4::uuid,$5::date,$6::numeric,$7::text,$8::text)',
      [actor, key, hash, factory, period, amount, note, reason]);
  }

  updateInvoice(actor: string, key: string, hash: string, id: string, status: string | null, amount: string | null, note: string | null, paidAt: string | null, reason: string | null) {
    return this.call('sobatnira.platform_update_invoice($1::uuid,$2::uuid,$3::text,$4::uuid,$5::text,$6::numeric,$7::text,$8::timestamptz,$9::text)',
      [actor, key, hash, id, status, amount, note, paidAt, reason]);
  }

  async settings() {
    const { rows } = await this.database.query<{ key: string; value: unknown; updated_at: Date | null; updated_by_email: string | null }>(
      'SELECT key, value, updated_at, updated_by_email FROM sobatnira.platform_settings_list()', []);
    return rows.map((r) => ({ key: r.key, value: r.value, updatedAt: iso(r.updated_at), updatedBy: r.updated_by_email }));
  }

  setSetting(actor: string, key: string, hash: string, setting: string, value: unknown, reason: string | null) {
    return this.call('sobatnira.platform_set_setting($1::uuid,$2::uuid,$3::text,$4::text,$5::jsonb,$6::text)',
      [actor, key, hash, setting, JSON.stringify(value), reason]);
  }
}
