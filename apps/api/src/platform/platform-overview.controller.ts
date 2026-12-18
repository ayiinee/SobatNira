import { Controller, Get, Query } from '@nestjs/common';
import { PlatformOnly } from '../auth/auth.decorators';
import { PlatformCostsRepository } from './platform-costs.repository';
import { PlatformPlansRepository } from './platform-plans.repository';
import { monthDays, monthKey, parseMonth, parseMonthRange, parseRange } from './platform-query';
import { PlatformReadRepository } from './platform-read.repository';
import { PlatformRevenueRepository, Revenue } from './platform-revenue.repository';


@Controller('platform')
export class PlatformOverviewController {
  constructor(private readonly read: PlatformReadRepository, private readonly costs: PlatformCostsRepository,
    private readonly plans: PlatformPlansRepository, private readonly revenues: PlatformRevenueRepository) {}

  @Get('metrics/revenue') @PlatformOnly('overview')
  async revenue(@Query('from') from?: string, @Query('to') to?: string) {
    const range = parseMonthRange(from, to);
    return { from: monthKey(range.from), to: monthKey(range.to), ...(await this.revenues.revenue(range.from, range.to)) };
  }

  @Get('overview') @PlatformOnly('overview')
  async overview(@Query('month') month?: string) {
    const m = parseMonth(month), days = monthDays(m), range = parseRange(days.from, days.to);
    const [adoption, quality, costs, quota, revenue] = await Promise.all([
      this.read.adoption(range), this.read.aiQuality(range, null), this.costs.costs(null, m),
      this.plans.quota(days.from), this.revenues.revenue(m, m)]) as unknown as [{ weeklyActiveFactories: number }, { approved: number; approvedWithoutCorrection: number },
      { totals: { variableCost: string; costPerNote: string | null; missingRates: string[] } },
      { items: Array<{ level: string | null; plan: unknown }> }, Revenue];
    const items = quota.items, r = revenue.months[0];
    return { month: monthKey(m), ...days,
      weeklyActiveFactories: adoption.weeklyActiveFactories, approvedNotes: quality.approved,
      approvedWithoutCorrection: quality.approvedWithoutCorrection,
      noCorrectionShare: quality.approved > 0 ? quality.approvedWithoutCorrection / quality.approved : null,
      variableCost: costs.totals.variableCost, costPerNote: costs.totals.costPerNote, missingRates: costs.totals.missingRates,
      quota: { exceeded: items.filter((i) => i.level === 'EXCEEDED').length, warning: items.filter((i) => i.level === 'WARNING').length,
        noPlan: items.filter((i) => i.plan === null).length, total: items.length },
      revenue: { mrr: r.mrr, payingTenants: r.payingTenants, logoChurn: r.logoChurn, nrr: r.nrr } };
  }
}
