import { Controller, Get, NotFoundException, Param, Query } from '@nestjs/common';
import { PlatformOnly } from '../auth/auth.decorators';
import { cursorDigits, cursorTimestamp, cursorUuid, decodeCursor, encodeCursor, parseLimit, parseRange, parseUuid } from './platform-query';
import { PlatformReadRepository } from './platform-read.repository';

@Controller('platform')
export class PlatformReadController {
  constructor(private readonly repository: PlatformReadRepository) {}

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
}
