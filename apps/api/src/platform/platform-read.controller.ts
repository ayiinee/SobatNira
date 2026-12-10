import { BadRequestException, Controller, Get, NotFoundException, Param, Query } from '@nestjs/common';
import { PlatformOnly } from '../auth/auth.decorators';
import { cursorDigits, cursorTimestamp, cursorUuid, decodeCursor, encodeCursor, parseLimit, parseRange, parseUuid } from './platform-query';
import { PlatformReadRepository } from './platform-read.repository';
import { PlatformStatusService } from './platform-status.service';

const DOCUMENT_TYPES = ['TRUCK_ARRIVAL_NOTE', 'PRODUCTION_NOTE'];
const JAKARTA_OFFSET = 7 * 3_600_000;
// Echo the inclusive Jakarta days the caller asked for; range.to is the exclusive next midnight.
const echoRange = (r: { from: Date; to: Date }) => ({
  from: new Date(r.from.getTime() + JAKARTA_OFFSET).toISOString().slice(0, 10),
  to: new Date(r.to.getTime() + JAKARTA_OFFSET - 86_400_000).toISOString().slice(0, 10),
});

@Controller('platform')
export class PlatformReadController {
  constructor(private readonly repository: PlatformReadRepository, private readonly status: PlatformStatusService) {}

  @Get('tenants')
  @PlatformOnly('tenants')
  async tenants(@Query('cursor') cursor?: string, @Query('limit') limit?: string) {
    const size = parseLimit(limit);
    const page = await this.repository.tenants(decodeCursor(cursor, [cursorTimestamp, cursorUuid]), size);
    return { items: page.items, nextCursor: page.nextCursor && encodeCursor(page.nextCursor) };
  }

  @Get('tenants/:id')
  @PlatformOnly('tenants')
  async tenant(@Param('id') id: string) {
    const tenant = await this.repository.tenant(parseUuid(id));
    if (!tenant) throw new NotFoundException('Tenant tidak ditemukan.');
    return tenant;
  }

  @Get('factories/:id/users')
  @PlatformOnly('users')
  async factoryUsers(@Param('id') id: string) {
    return { items: await this.repository.factoryUsers(parseUuid(id)) };
  }

  @Get('audit')
  @PlatformOnly('audit')
  async audit(@Query('tenantId') tenantId?: string, @Query('from') from?: string, @Query('to') to?: string,
    @Query('cursor') cursor?: string, @Query('limit') limit?: string) {
    const range = parseRange(from, to);
    const page = await this.repository.audit({ tenantId: tenantId ? parseUuid(tenantId) : undefined,
      ...range, beforeId: decodeCursor(cursor, [cursorDigits])?.[0], limit: parseLimit(limit) });
    return { items: page.items, nextCursor: page.nextCursor && encodeCursor(page.nextCursor) };
  }

  @Get('metrics/adoption')
  @PlatformOnly('adoption')
  async adoption(@Query('from') from?: string, @Query('to') to?: string) {
    const range = parseRange(from, to);
    return { ...(await this.repository.adoption(range)), ...echoRange(range) };
  }

  @Get('metrics/ai-quality')
  @PlatformOnly('ai-quality')
  async aiQuality(@Query('from') from?: string, @Query('to') to?: string, @Query('documentType') documentType?: string) {
    if (documentType && !DOCUMENT_TYPES.includes(documentType)) throw new BadRequestException('Tipe nota tidak valid.');
    const range = parseRange(from, to);
    return { ...(await this.repository.aiQuality(range, documentType || null)), ...echoRange(range) };
  }

  @Get('system/status')
  @PlatformOnly('system')
  systemStatus() {
    return this.status.status();
  }
}
