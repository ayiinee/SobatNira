import { Body, Controller, ForbiddenException, Get, Header, Headers, HttpCode, NotFoundException, Param, Post, Query,
  StreamableFile } from '@nestjs/common';
import { CurrentPlatformAdmin, PlatformOnly } from '../auth/auth.decorators';
import { FactoryAccess } from '../auth/auth.types';
import { asFactoryUser } from '../auth/factory-principal';
import { MediaStorage } from '../documents/media';
import { Review } from '../documents/review';
import { ImageVariantCache } from '../evidence/image-variant-cache';
import { imageVariant } from '../evidence/image-variant';
import { parseUuid } from '../platform/platform-query';
import { PlatformAccess } from '../platform/platform.types';
import { idempotencyKey, requestHash, requiredReason, unwrap } from '../platform/platform-write';
import { Batches } from '../production/batches';
import { SupportRepository } from './support.repository';

type Payload = Record<string, unknown> | undefined;
const NO_STORE = 'private, no-store';
const notFound = () => new NotFoundException('Nota tidak ditemukan.');

// Superadmin support access. Partner data is read only while the owner's grant is active, as the granting owner,
// through the same read code the owner's app uses; every read is checked and audited (support.view) first.
@Controller('platform')
export class SupportPlatformController {
  constructor(private readonly repository: SupportRepository, private readonly review: Review, private readonly batches: Batches,
    private readonly media: MediaStorage, private readonly variants: ImageVariantCache) {}

  @Get('factories/:id/support') @PlatformOnly('support-access') @Header('Cache-Control', NO_STORE)
  async status(@Param('id') id: string) {
    return this.repository.status(parseUuid(id));
  }

  @Post('factories/:id/support-requests') @HttpCode(200) @PlatformOnly('support-access')
  async request(@CurrentPlatformAdmin() admin: PlatformAccess, @Headers('idempotency-key') raw: string | undefined,
    @Param('id') id: string, @Body() body: Payload) {
    const key = idempotencyKey(raw), factory = parseUuid(id), reason = requiredReason(body?.reason);
    return unwrap(await this.repository.request(admin.userId, key, requestHash('platform_support_request', [factory, reason]), factory, reason));
  }

  @Get('support/:factoryId/notes') @PlatformOnly('support-access') @Header('Cache-Control', NO_STORE)
  async notes(@CurrentPlatformAdmin() admin: PlatformAccess, @Param('factoryId') id: string,
    @Query('status') status?: string, @Query('page') page?: string) {
    const factory = parseUuid(id);
    return this.as(admin, factory, 'notes', null, (a) =>
      this.review.list(a.userId, status || 'VALIDATED', Number(page || 1), 20, factory));
  }

  @Get('support/:factoryId/notes/:taskId') @PlatformOnly('support-access') @Header('Cache-Control', NO_STORE)
  async note(@CurrentPlatformAdmin() admin: PlatformAccess, @Param('factoryId') id: string, @Param('taskId') taskId: string) {
    const factory = parseUuid(id), task = parseUuid(taskId);
    const detail = await this.as(admin, factory, 'note', task, (a) => this.review.detail(a.userId, task));
    if (detail.factory_id !== factory) throw notFound();
    return { ...detail, actions: [] };
  }

  @Get('support/:factoryId/notes/:taskId/assets/:assetId') @PlatformOnly('support-access')
  @Header('Cache-Control', NO_STORE) @Header('X-Content-Type-Options', 'nosniff')
  async photo(@CurrentPlatformAdmin() admin: PlatformAccess, @Param('factoryId') id: string, @Param('taskId') taskId: string,
    @Param('assetId') assetId: string, @Query() query: unknown) {
    const factory = parseUuid(id), task = parseUuid(taskId), asset = parseUuid(assetId), variant = imageVariant(query);
    const result = await this.as(admin, factory, 'photo', `${task}/${asset}`, async (a) => {
      const m = await this.review.asset(a.userId, task, asset);
      if (m.factory_id !== factory) throw notFound();
      return this.variants.render(`${m.tenant_id}/${m.factory_id}`, { sha256: m.sha256, bytes: m.size_bytes, mime: m.mime_type },
        variant, () => this.media.verifiedRead(m.object_key, m));
    });
    return new StreamableFile(result.bytes, { type: result.mime, length: result.bytes.length, disposition: 'inline' });
  }

  @Get('support/:factoryId/production-report') @PlatformOnly('support-access') @Header('Cache-Control', NO_STORE)
  async productionReport(@CurrentPlatformAdmin() admin: PlatformAccess, @Param('factoryId') id: string, @Query() query: unknown) {
    const factory = parseUuid(id);
    return this.as(admin, factory, 'production-report', null, (a) => this.batches.productionReport(a, query));
  }

  @Get('support/:factoryId/profit-report') @PlatformOnly('support-access') @Header('Cache-Control', NO_STORE)
  async profitReport(@CurrentPlatformAdmin() admin: PlatformAccess, @Param('factoryId') id: string, @Query() query: unknown) {
    const factory = parseUuid(id);
    return this.as(admin, factory, 'profit-report', null, (a) => this.batches.report(a, query));
  }

  // Checked per request against the database; the read runs under the owner's factory principal (migration 037).
  private async as<T>(admin: PlatformAccess, factory: string, source: string, ref: string | null,
    work: (access: FactoryAccess) => Promise<T>): Promise<T> {
    const open = await this.repository.open(admin.userId, factory, source, ref);
    if (!open) throw new ForbiddenException('Izin akses support tidak aktif.');
    const access: FactoryAccess = { userId: open.ownerId, tenantId: open.tenantId, tenantName: '', factoryId: factory, factoryName: '', role: 'owner' };
    return asFactoryUser(open.ownerId, factory, () => work(access));
  }
}
