import { Controller, Get, Query } from '@nestjs/common';
import { PlatformOnly } from '../auth/auth.decorators';
import { PlatformCostsRepository } from './platform-costs.repository';
import { PlatformPlansRepository } from './platform-plans.repository';
import { monthDays, parseMonth, parseMonthRange, parseRange } from './platform-query';
import { PlatformReadRepository } from './platform-read.repository';
import { PlatformRevenueRepository } from './platform-revenue.repository';

const key = (d: Date) => d.toISOString().slice(0, 7);

@Controller('platform')
export class PlatformOverviewController {
  constructor(private readonly read: PlatformReadRepository, private readonly costs: PlatformCostsRepository,
    private readonly plans: PlatformPlansRepository, private readonly revenues: PlatformRevenueRepository) {}

  @Get('metrics/revenue') @PlatformOnly('overview')
  async revenue(@Query('from') from?: string, @Query('to') to?: string) {
    const range = parseMonthRange(from, to);
    return { from: key(range.from), to: key(range.to), ...(await this.revenues.revenue(range.from, range.to)) };
  }

  @Get('overview') @PlatformOnly('overview')
  async overview(@Query('month') month?: string) {
    const m = parseMonth(month), days = monthDays(m), range = parseRange(days.from, days.to);
    const [adoption, quality, costs, quota, revenue] = await Promise.all([
      this.read.adoption(range), this.read.aiQuality(range, null), this.costs.costs(null, m),
      this.plans.quota(days.from), this.revenues.revenue(m, m)]) as [any, any, any, { items: Array<{ level: string | null; plan: unknown }> }, any];
    const items = quota.items, r = revenue.months[0];
    return { month: key(m), ...days,
      weeklyActiveFactories: adoption.weeklyActiveFactories, approvedNotes: quality.approved,
      approvedWithoutCorrection: quality.approvedWithoutCorrection,
      noCorrectionShare: quality.approved > 0 ? quality.approvedWithoutCorrection / quality.approved : null,
      variableCost: costs.totals.variableCost, costPerNote: costs.totals.costPerNote, missingRates: costs.totals.missingRates,
      quota: { exceeded: items.filter((i) => i.level === 'EXCEEDED').length, warning: items.filter((i) => i.level === 'WARNING').length,
        noPlan: items.filter((i) => i.plan === null).length, total: items.length },
      revenue: { mrr: r.mrr, payingTenants: r.payingTenants, logoChurn: r.logoChurn, nrr: r.nrr } };
  }
}
