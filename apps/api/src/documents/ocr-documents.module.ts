import { ImageVariantCache } from '../evidence/image-variant-cache';
import { ImageCacheModule } from '../evidence/image-cache.module';
import { BadRequestException, Body, CanActivate, ConflictException, Controller, Delete, ExecutionContext, Get, Header, Headers,
  HttpCode, Injectable, Module, NotFoundException, Param, Patch, Post, Put, Query, ServiceUnavailableException, StreamableFile,
  UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Public } from '../auth/auth.decorators';
import { assertBusinessMigrationsApplied } from '../database/migrations';
import { MAX_IMAGE_BYTES, readInbound, requireDispatchProtocol, requireServiceToken, requireUuid } from './contracts';
import { Database, OcrWorkerDatabase } from './database';
import { Intake } from './intake';
import { imageMime, MediaStorage } from './media';
import { validateEvidence } from '../evidence/evidence.validation';
import { imageVariant, renderImageVariant } from '../evidence/image-variant';
import { DocumentProcessor } from './processing';
import { Review } from './review';
import { ReviewPush } from './review-push';
import { Notices } from './notices';
import { TruckIntake } from './truck-intake';
import { MillingModule } from '../milling/milling.module';
import { ProductionMilling } from './production-milling';
import { StockReconciliation } from './stock-reconciliation';
import { Operators, OperatorsController } from './operators';
import { asService, verifiedAdapter } from '../auth/factory-principal';
import { object } from '../production/production.dto';

@Injectable()
export class AdapterGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    requireServiceToken(context.switchToHttp().getRequest().headers['x-internal-service-token'], process.env.WHATSAPP_ADAPTER_INTERNAL_TOKEN);
    verifiedAdapter();
    return true;
  }
}

// These routes use the adapter token instead of the factory access guard.
@Public()
@Controller('internal/v1/whatsapp')
@UseGuards(AdapterGuard)
class WhatsAppController {
  constructor(private readonly intake: Intake, private readonly notices: Notices, private readonly db: Database) {}

  @Get('ready')
  @Header('Cache-Control', 'private, no-store')
  async readiness() {
    if (process.env.DOCUMENT_WORKER_ENABLED !== 'true') throw new ServiceUnavailableException('Periksa DOCUMENT_WORKER_ENABLED');
    try { await this.db.assertMigrationsApplied(); }
    catch { throw new ServiceUnavailableException('Periksa DATABASE_URL dan jalankan db:migrate:ocr'); }
    try { await assertBusinessMigrationsApplied(this.db); }
    catch { throw new ServiceUnavailableException('Periksa DATABASE_URL dan jalankan db:migrate'); }
    return { status: 'ok', component: 'sobatnira-whatsapp-intake', mode: process.env.SOBATNIRA_MODE ?? 'legacy' };
  }

  @Get('notices/protocol')
  @Header('Cache-Control', 'private, no-store')
  dispatchProtocol() { return { version: 2 }; }

  @Post('notices/claim')
  @HttpCode(200)
  claimNotice(@Headers('x-sobatnira-dispatch-protocol') version?:string) {
    requireDispatchProtocol(version);
    return this.notices.claim();
  }

  @Post('notices/:id/begin')
  @HttpCode(200)
  beginNotice(@Param('id') id:string,@Body() body?:{claim_token?:unknown}) {
    return this.notices.begin(requireUuid(id),requireUuid(body?.claim_token));
  }

  @Post('notices/:id/result')
  @HttpCode(200)
  finishNotice(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.notices.result(requireUuid(id), body);
  }

  @Post('inbound')
  @HttpCode(202)
  @UseInterceptors(FileInterceptor('media', { limits: { fileSize: MAX_IMAGE_BYTES, files: 1, fields: 1, fieldSize: 16 * 1024, parts: 3 } }))
  async photo(@Headers('idempotency-key') key: string, @Body('event') raw: string,
    @UploadedFile() file?: { buffer: Buffer; mimetype: string }) {
    if (!file || typeof raw !== 'string') throw new BadRequestException('Kirim satu foto dan metadata event');
    let event: unknown;
    try { event = JSON.parse(raw); }
    catch { throw new BadRequestException('Metadata event bukan JSON'); }
    const inbound = readInbound(event, 'IMAGE', key);
    const mime = imageMime(file.buffer, file.mimetype);
    if (inbound.media_mime_type && inbound.media_mime_type !== mime) throw new BadRequestException('Tipe media tidak cocok');
    await validateEvidence({ ...file, size: file.buffer.length });
    const result = await this.intake.photo(inbound, mime, file.buffer);
    if (result.duplicate) return result;
    const committed = Date.now();
    // Jobs ahead of this photo let the operator know the expected wait.
    const { rows: [queue] } = await this.db.query<{ ahead: number }>(`SELECT count(*)::int AS ahead FROM document_jobs
      WHERE status IN ('QUEUED','PROCESSING') AND revision_id<>$1`, [result.revision_id]);
    return { ...result, commit_confirmed_at_ms: committed, queue_ahead: queue.ahead };
  }

  @Get('documents/:documentId/revisions/:revisionId')
  @Header('Cache-Control', 'private, no-store')
  status(@Param('documentId') id: string, @Param('revisionId') revision: string, @Headers('x-operator-phone') sender: string) {
    return this.intake.status(sender, requireUuid(id), requireUuid(revision));
  }

  @Get('documents/:documentId/revisions/:revisionId/preview')
  @Header('Cache-Control', 'private, no-store')
  async preview(@Param('documentId') id: string, @Param('revisionId') revision: string, @Headers('x-operator-phone') sender: string,
    @Query('view') view: string) {
    if (view !== 'overview' && view !== 'question') throw new BadRequestException('Tampilan foto tidak dikenal');
    const image = await this.intake.preview(sender, requireUuid(id), requireUuid(revision), view);
    if (!image) throw new NotFoundException();
    return new StreamableFile(image, { type: 'image/jpeg' });
  }

  @Post('documents/:documentId/revisions/:revisionId/retry-notice')
  @HttpCode(200)
  retryNotice(@Param('documentId') id: string, @Param('revisionId') revision: string,
    @Headers('x-operator-phone') phone: string, @Headers('x-chat-id') chat: string,
    @Body() body?: { question_id?: string }) {
    if (!/^\+[1-9][0-9]{7,14}$/.test(phone) || !chat || chat.length > 255) {
      throw new BadRequestException('Percakapan tidak valid');
    }
    return this.notices.retry(phone, chat, requireUuid(id), requireUuid(revision),
      body?.question_id == null ? null : requireUuid(body.question_id));
  }

  @Get('quoted-context')
  @Header('Cache-Control', 'private, no-store')
  quotedContext(@Headers('x-operator-phone') phone: string, @Headers('x-chat-id') chat: string,
    @Headers('x-quoted-message-id') quote: string, @Query('action') action?: string) {
    if (!/^\+[1-9][0-9]{7,14}$/.test(phone) || !chat || chat.length > 255 || !quote || quote.length > 255) {
      throw new BadRequestException('Rujukan percakapan tidak valid');
    }
    return action === 'true' ? this.intake.quotedActionContext(phone, chat, quote) : this.intake.quotedContext(phone, chat, quote);
  }

  @Get('latest-context')
  @Header('Cache-Control', 'private, no-store')
  latestContext(@Headers('x-operator-phone') phone: string, @Headers('x-chat-id') chat: string) {
    if (!/^\+[1-9][0-9]{7,14}$/.test(phone) || !chat || chat.length > 255) {
      throw new BadRequestException('Percakapan tidak valid');
    }
    return this.intake.latestContext(phone, chat);
  }

  @Get('open-drafts')
  @Header('Cache-Control', 'private, no-store')
  openDrafts(@Headers('x-operator-phone') phone: string, @Headers('x-chat-id') chat: string) {
    if (!/^\+[1-9][0-9]{7,14}$/.test(phone) || !chat || chat.length > 255) {
      throw new BadRequestException('Percakapan tidak valid');
    }
    return this.intake.openDrafts(phone, chat);
  }

  @Post('text-events')
  @HttpCode(200)
  reply(@Headers('idempotency-key') key: string, @Body() body: { event?: unknown; action?: Parameters<Intake['reply']>[1] }) {
    if (!body?.action) throw new BadRequestException('Aksi operator wajib');
    return this.intake.reply(readInbound(body.event, 'TEXT', key), body.action);
  }
}

// Media reads verify the OCR service token before querying storage.
@Public()
@Controller('internal/v1/ocr/media')
class OcrMediaController {
  constructor(private readonly db: Database, private readonly media: MediaStorage) {}

  @Get(':key')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async get(@Headers('x-internal-service-token') token: string, @Param('key') key: string,
    @Headers('x-ocr-job') job?: string, @Headers('x-ocr-claim') claim?: string) {
    requireServiceToken(token, process.env.AI_SERVICE_INTERNAL_TOKEN);
    if (!/^[a-f0-9]{64}$/.test(key)) throw new NotFoundException();
    const lease = this.db.factoryIsolation;
    if (lease && (!job || !claim || !/^[a-f0-9-]{36}$/i.test(job) || !/^[a-f0-9-]{36}$/i.test(claim)))
      throw new NotFoundException();
    let reference: string[] = [];
    if (lease) {
      try { reference=[requireUuid(job!),requireUuid(claim!)]; }
      catch { throw new NotFoundException(); }
    }
    const { rows: [asset] } = await asService('media',()=>this.db.query<{
      mime_type: string; size_bytes: number; sha256: string }>(lease ? `
      SELECT m.mime_type,m.size_bytes,m.sha256 FROM document_jobs j
      JOIN document_revisions r ON r.id=j.revision_id
      JOIN source_documents d ON (d.id,d.current_revision_id)=(r.document_id,r.id)
      JOIN document_submissions s ON (s.id,s.document_id)=(r.submission_id,d.id)
      JOIN media_assets m ON (m.id,m.factory_id)=(s.media_asset_id,d.factory_id)
      JOIN sobatnira.factories f ON f.id=d.factory_id AND f.is_active
      JOIN sobatnira.tenants t ON t.id=f.tenant_id AND t.is_active
      WHERE m.object_key=$1 AND j.id=$2 AND j.claim_token=$3
        AND j.status='PROCESSING' AND j.lease_until>clock_timestamp()`
        : 'SELECT mime_type,size_bytes,sha256 FROM media_assets WHERE object_key=$1', [key,...reference]));
    if (!asset) throw new NotFoundException();
    const result = await renderImageVariant(() => this.media.verifiedRead(key, asset),
      { sha256: asset.sha256, bytes: asset.size_bytes, mime: asset.mime_type }, 'original');
    return new StreamableFile(result.bytes, { type: result.mime });
  }
}

@Public()
@Controller('internal/v1/ocr/observations')
class OcrObservationsController {
  constructor(private readonly db: Database) {}

  @Post('gemini')
  @HttpCode(200)
  async gemini(@Headers('x-internal-service-token') token: string,@Body() input:unknown) {
    requireServiceToken(token,process.env.AI_SERVICE_INTERNAL_TOKEN);
    if (process.env.AI_EXECUTION_LEDGER_ENABLED!=='true') throw new NotFoundException();
    const b=object(input,['job','claim','document','revision','request','ordinal','phase','duration','error']);
    const ids=[b.job,b.claim,b.document,b.revision,b.request].map(requireUuid);
    const n=b.ordinal, phase=b.phase, duration=b.duration, error=b.error;
    if (typeof n!=='number' || !Number.isInteger(n) || n<1 || n>3 ||
        (phase!=='start' && phase!=='finish') ||
        (phase==='start' && (duration!==null || error!==null)) ||
        (phase==='finish' && (typeof duration!=='number' || !Number.isInteger(duration) || duration<0 || duration>60_000)) ||
        (error!==null && (typeof error!=='string' || !['TIMEOUT','RATE_LIMITED','SERVICE_UNAVAILABLE',
          'HTTP_REJECTED','NETWORK_ERROR','INVALID_RESPONSE'].includes(error))))
      throw new BadRequestException('Observasi provider OCR tidak valid.');
    const {rows:[ack]}=await asService('media',()=>this.db.query<{accepted:boolean}>(
      'SELECT sobatnira.record_gemini_observation($1,$2,$3,$4,$5,$6,$7,$8,$9) AS accepted',
      [...ids,n,phase,duration,error])).catch(error => {
        if (error?.code==='23514') throw new ConflictException('ID observasi OCR telah digunakan dengan isi berbeda.');
        throw error;
      });
    if (!ack?.accepted) throw new NotFoundException();
    return ack;
  }
}

// Review validates the Supabase token and its own review membership.
@Public()
@Controller('api/v1/mobile')
class MobileReviewController {
  constructor(private readonly review: Review, private readonly media: MediaStorage, private readonly push: ReviewPush, private readonly variants: ImageVariantCache) {}

  @Put('review-push')
  async registerPush(@Headers('authorization') token: string, @Body('installation_id') id: unknown, @Body('factory_id') factory: unknown) {
    return this.push.register(await this.review.user(token), id, factory);
  }

  @Delete('review-push')
  async revokePush(@Headers('authorization') token: string, @Body('installation_id') id: unknown) {
    return this.push.revoke(await this.review.user(token), id);
  }

  @Get('review-notifications')
  @Header('Cache-Control', 'private, no-store')
  async notifications(@Headers('authorization') token: string, @Query('factory_id') factory?: string) {
    return this.review.unreadNotifications(await this.review.user(token), factory);
  }

  @Patch('review-notifications/:id/read')
  async markRead(@Headers('authorization') token: string, @Param('id') id: string,
    @Body('revision_id') revision?: unknown) {
    return this.review.markNotificationRead(await this.review.user(token), requireUuid(id),
      revision === undefined ? undefined : requireUuid(revision));
  }

  @Get('review-tasks')
  @Header('Cache-Control', 'private, no-store')
  async list(@Headers('authorization') token: string, @Query('status') status = 'PENDING_VALIDATION',
    @Query('page') page = '1', @Query('page_size') limit = '20', @Query('factory_id') factory?: string,
    @Query('revision_id') revision?: string, @Query('document_type') documentType?: string,
    @Query('received_from') receivedFrom?: string, @Query('received_before') receivedBefore?: string) {
    return this.review.list(await this.review.user(token), status, Number(page), Number(limit), factory, revision,
      { documentType, receivedFrom, receivedBefore });
  }

  @Get('kloter-reviews')
  @Header('Cache-Control', 'private, no-store')
  async kloterReviews(@Headers('authorization') token: string, @Query('factory_id') factory: string) {
    return this.review.kloterReviews(await this.review.user(token), requireUuid(factory));
  }

  @Get('review-tasks/:id')
  @Header('Cache-Control', 'private, no-store')
  async detail(@Headers('authorization') token: string, @Param('id') id: string) {
    return this.review.detail(await this.review.user(token), requireUuid(id));
  }

  @Get('review-tasks/:id/intake-lots')
  @Header('Cache-Control', 'private, no-store')
  async intakeLots(@Headers('authorization') token: string, @Param('id') id: string, @Query() query: unknown) {
    return this.review.intakeLots(await this.review.user(token), requireUuid(id), query);
  }

  @Get('review-tasks/:id/milling-lots')
  @Header('Cache-Control', 'private, no-store')
  async millingLots(@Headers('authorization') token: string, @Param('id') id: string, @Query() query: unknown) {
    return this.review.productionLots(await this.review.user(token), requireUuid(id), query, 'PRODUCTION_NOTE');
  }

  @Get('review-tasks/:id/assets/:asset')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async asset(@Headers('authorization') token: string, @Param('id') id: string, @Param('asset') asset: string, @Query() query: unknown) {
    const media = await this.review.asset(await this.review.user(token), requireUuid(id), requireUuid(asset));
    const result = await this.variants.render(`${media.tenant_id}/${media.factory_id}`,
      {sha256:media.sha256,bytes:media.size_bytes,mime:media.mime_type},imageVariant(query),
      ()=>this.media.verifiedRead(media.object_key,media));
    return new StreamableFile(result.bytes, { type: result.mime, length: result.bytes.length, disposition: 'inline' });
  }

  @Patch('documents/:id/draft')
  async correct(@Headers('authorization') token: string, @Headers('idempotency-key') key: string,
    @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.review.change(await this.review.user(token), requireUuid(id), 'CORRECT', key, body);
  }

  @Post('documents/:id/validate')
  @HttpCode(200)
  async validate(@Headers('authorization') token: string, @Headers('idempotency-key') key: string,
    @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.review.change(await this.review.user(token), requireUuid(id), 'VALIDATE', key, body);
  }

  @Post('documents/:id/manual-draft')
  @HttpCode(200)
  async manualDraft(@Headers('authorization') token: string, @Headers('idempotency-key') key: string,
    @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.review.change(await this.review.user(token), requireUuid(id), 'MANUAL_ENTRY', key, body);
  }

  @Post('documents/:id/reconcile')
  @HttpCode(200)
  async reconcile(@Headers('authorization') token: string, @Headers('idempotency-key') key: string,
    @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.review.change(await this.review.user(token), requireUuid(id), 'RECONCILE', key, body);
  }

  @Post('documents/:id/return')
  @HttpCode(200)
  async return(@Headers('authorization') token: string, @Headers('idempotency-key') key: string,
    @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.review.change(await this.review.user(token), requireUuid(id), 'RETURN', key, body);
  }
}

@Module({
  imports: [ImageCacheModule, MillingModule],
  controllers: [WhatsAppController, OcrMediaController, OcrObservationsController, MobileReviewController, OperatorsController],
  providers: [AdapterGuard, Database, OcrWorkerDatabase, DocumentProcessor, Intake, MediaStorage, Notices, Review, ReviewPush, TruckIntake,
    ProductionMilling, StockReconciliation, Operators],
  exports: [AdapterGuard, Database, Intake, MediaStorage, Review],
})
export class OcrDocumentsModule {}
