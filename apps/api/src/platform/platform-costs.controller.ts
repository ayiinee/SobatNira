import { BadRequestException, Body, Controller, Get, Put, Query } from '@nestjs/common';
import { CurrentPlatformAdmin, PlatformOnly } from '../auth/auth.decorators';
import { parseMonth, parseUuid } from './platform-query';
import { PlatformCostsRepository } from './platform-costs.repository';
import { COST_KINDS, PlatformAccess } from './platform.types';

const validDate = (raw: unknown): raw is string => {
  const m = typeof raw === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw) : null;
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === raw;
};
const monthKey = (d: Date) => d.toISOString().slice(0, 7);

@Controller('platform')
export class PlatformCostsController {
  constructor(private readonly repository: PlatformCostsRepository) {}

  @Get('usage')
  @PlatformOnly('usage')
  async usage(@Query('factoryId') factoryId?: string, @Query('month') month?: string) {
    const m = parseMonth(month);
    return { month: monthKey(m), ...(await this.repository.usage(factoryId ? parseUuid(factoryId) : null, m)) };
  }

  @Get('costs')
  @PlatformOnly('costs')
  async costs(@Query('tenantId') tenantId?: string, @Query('month') month?: string) {
    const m = parseMonth(month);
    return { month: monthKey(m), ...(await this.repository.costs(tenantId ? parseUuid(tenantId) : null, m)) };
  }

  @Get('cost-rates')
  @PlatformOnly('costs')
  async rates() {
    return { items: await this.repository.rates() };
  }

  @Put('cost-rates')
  @PlatformOnly('costs')
  async setRate(@CurrentPlatformAdmin() admin: PlatformAccess, @Body() body: Record<string, unknown> | undefined) {
    const { kind, unitCost, effectiveFrom, reason } = body ?? {};
    if (typeof kind !== 'string' || !(COST_KINDS as readonly string[]).includes(kind)) throw new BadRequestException('Jenis biaya tidak valid.');
    if (typeof unitCost !== 'string' || !/^\d{1,12}(\.\d{1,6})?$/.test(unitCost)) throw new BadRequestException('Tarif tidak valid.');
    if (!validDate(effectiveFrom)) throw new BadRequestException('Tanggal berlaku tidak valid.');
    const why = typeof reason === 'string' ? reason.trim() : '';
    if (why.length < 3 || why.length > 500) throw new BadRequestException('Alasan wajib diisi.');
    await this.repository.setRate(admin.userId, kind, unitCost, effectiveFrom, why);
    return { kind, unitCost, currency: 'IDR', effectiveFrom };
  }
}
