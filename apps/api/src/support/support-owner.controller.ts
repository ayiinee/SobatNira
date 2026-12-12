import { BadRequestException, Body, Controller, Get, Header, HttpCode, Param, Post } from '@nestjs/common';
import { CurrentFactory, FactoryRoles } from '../auth/auth.decorators';
import { FactoryAccess } from '../auth/auth.types';
import { parseUuid } from '../platform/platform-query';
import { unwrap } from '../platform/platform-write';
import { SupportDuration, SupportRepository } from './support.repository';

type Payload = Record<string, unknown> | undefined;
const duration = (raw: unknown): SupportDuration => {
  if (raw !== '24h' && raw !== '7d') throw new BadRequestException('Durasi tidak valid.');
  return raw;
};

// The owner's side of support access. The database re-checks that the caller is an active owner of this factory.
@Controller('tenants/:tenantId/factories/:factoryId')
@FactoryRoles('owner')
export class SupportOwnerController {
  constructor(private readonly repository: SupportRepository) {}

  @Get('support-access') @Header('Cache-Control', 'private, no-store')
  async state(@CurrentFactory() a: FactoryAccess) {
    return unwrap(await this.repository.ownerState(a.userId, a.tenantId, a.factoryId));
  }

  @Get('support-access/history') @Header('Cache-Control', 'private, no-store')
  async history(@CurrentFactory() a: FactoryAccess) {
    return unwrap(await this.repository.ownerHistory(a.userId, a.tenantId, a.factoryId));
  }

  @Post('support-access') @HttpCode(200)
  async grant(@CurrentFactory() a: FactoryAccess, @Body() body: Payload) {
    const d = duration(body?.duration);
    return unwrap(await this.repository.grant(a.userId, a.tenantId, a.factoryId, d, null));
  }

  @Post('support-access/:grantId/revoke') @HttpCode(200)
  async revoke(@CurrentFactory() a: FactoryAccess, @Param('grantId') id: string) {
    const grant = parseUuid(id);
    return unwrap(await this.repository.revoke(a.userId, a.tenantId, a.factoryId, grant));
  }

  @Post('support-requests/:requestId/approve') @HttpCode(200)
  async approve(@CurrentFactory() a: FactoryAccess, @Param('requestId') id: string, @Body() body: Payload) {
    const request = parseUuid(id), d = duration(body?.duration);
    return unwrap(await this.repository.grant(a.userId, a.tenantId, a.factoryId, d, request));
  }

  @Post('support-requests/:requestId/reject') @HttpCode(200)
  async reject(@CurrentFactory() a: FactoryAccess, @Param('requestId') id: string) {
    const request = parseUuid(id);
    return unwrap(await this.repository.reject(a.userId, a.tenantId, a.factoryId, request));
  }
}
