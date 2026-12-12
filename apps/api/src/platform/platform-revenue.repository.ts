import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

export type Revenue = { currency: string; months: Array<{ month: string; mrr: string; payingTenants: number; churnedTenants: number;
  logoChurn: number | null; nrr: number | null }>; tenants: unknown[] };

@Injectable()
export class PlatformRevenueRepository {
  constructor(private readonly database: DatabaseService) {}

  async revenue(from: Date, to: Date): Promise<Revenue> {
    const { rows } = await this.database.query<{ result: Revenue }>('SELECT sobatnira.platform_revenue($1::date, $2::date) AS result',
      [from.toISOString().slice(0, 10), to.toISOString().slice(0, 10)]);
    return rows[0].result;
  }
}
