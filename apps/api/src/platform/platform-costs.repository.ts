import { ConflictException, Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { CostRate } from './platform.types';

const money = (v: unknown): string | null => (v === null || v === undefined ? null : Number(v).toFixed(2));
const day = (d: Date) => d.toISOString().slice(0, 10);

interface CostItem { variableCost: unknown; costPerNote: unknown; byKind: Array<{ cost: unknown }> }

@Injectable()
export class PlatformCostsRepository {
  constructor(private readonly database: DatabaseService) {}

  async usage(factoryId: string | null, month: Date): Promise<Record<string, unknown>> {
    const { rows } = await this.database.query<{ result: Record<string, unknown> }>(
      'SELECT sobatnira.platform_usage($1::uuid, $2::date) AS result', [factoryId, day(month)]);
    return rows[0].result;
  }

  async costs(tenantId: string | null, month: Date): Promise<Record<string, unknown>> {
    const { rows } = await this.database.query<{ result: Record<string, unknown> & { items: CostItem[]; totals: CostItem } }>(
      'SELECT sobatnira.platform_costs($1::uuid, $2::date) AS result', [tenantId, day(month)]);
    const r = rows[0].result;
    const fix = <T extends CostItem>(x: T) => ({ ...x, variableCost: money(x.variableCost), costPerNote: money(x.costPerNote) });
    return { ...r,
      items: r.items.map((i) => ({ ...fix(i), byKind: i.byKind.map((k) => ({ ...k, cost: money(k.cost) })) })),
      totals: fix(r.totals) };
  }

  async rates(): Promise<CostRate[]> {
    const { rows } = await this.database.query<{ kind: string; unit_cost: string; currency: string; effective_from: string;
      created_at: Date; created_by_email: string | null; current: boolean | null }>(
      `SELECT kind, unit_cost::text AS unit_cost, currency, effective_from::text AS effective_from, created_at,
         created_by_email, current FROM sobatnira.platform_cost_rates()`, []);
    return rows.map((r) => ({ kind: r.kind, unitCost: r.unit_cost, currency: r.currency, effectiveFrom: r.effective_from,
      createdAt: r.created_at.toISOString(), createdBy: r.created_by_email, current: r.current === true }));
  }

  async setRate(actor: string, kind: string, unitCost: string, effectiveFrom: string, reason: string): Promise<void> {
    try {
      await this.database.query('SELECT sobatnira.platform_set_cost_rate($1::uuid, $2::text, $3::numeric, $4::date, $5::text)',
        [actor, kind, unitCost, effectiveFrom, reason]);
    } catch (error) {
      // DatabaseService already maps 23505 to a generic ConflictException; raw drivers expose error.code.
      if ((error as { code?: string }).code === '23505' || error instanceof ConflictException) {
        throw new ConflictException('Tarif untuk jenis dan tanggal itu sudah ada.');
      }
      throw error;
    }
  }
}
