import { Body, CanActivate, Controller, Get, Header, Headers, HttpCode, Injectable, Param, Post, ServiceUnavailableException, StreamableFile, UseGuards } from '@nestjs/common';
import { Public } from '../auth/auth.decorators';
import { requireDispatchProtocol, requireUuid } from '../documents/contracts';
import { AdapterGuard } from '../documents/ocr-documents.module';
import { Attachments } from './attachments';
import { Conversation } from './conversation';
import { rolesEnabled } from './links';
import { Outbox } from './outbox';

@Injectable()
export class RolesEnabledGuard implements CanActivate {
  canActivate() {
    if (!rolesEnabled()) throw new ServiceUnavailableException('WhatsApp untuk admin dan owner belum diaktifkan.');
    return true;
  }
}

// These routes use the adapter token instead of the factory access guard.
@Public()
@Controller('internal/v1/whatsapp/roles')
@UseGuards(AdapterGuard, RolesEnabledGuard)
export class WhatsAppBridgeController {
  constructor(private readonly outbox: Outbox, private readonly conversation: Conversation,
    private readonly attachments: Attachments) {}

  @Post('messages')
  @HttpCode(200)
  receive(@Body() body: unknown) { return this.conversation.receive(body); }

  @Post('outbox/claim')
  @HttpCode(200)
  claim(@Headers('x-sobatnira-dispatch-protocol') version?: string) {
    requireDispatchProtocol(version);
    return this.outbox.claim();
  }

  @Get('outbox/:id/media')
  @Header('Cache-Control', 'private, no-store')
  async media(@Param('id') id: string, @Headers('x-claim-token') claim?: string) {
    const { bytes, type, name } = await this.attachments.read(requireUuid(id), requireUuid(claim));
    return new StreamableFile(bytes, { type, length: bytes.length, disposition: `attachment; filename="${name}"` });
  }

  @Post('outbox/:id/begin')
  @HttpCode(200)
  begin(@Param('id') id: string, @Body() body?: { claim_token?: unknown }) {
    return this.outbox.begin(requireUuid(id), requireUuid(body?.claim_token));
  }

  @Post('outbox/:id/result')
  @HttpCode(200)
  result(@Param('id') id: string, @Body() body?: Record<string, unknown>) {
    return this.outbox.complete(requireUuid(id), requireUuid(body?.claim_token), body ?? {});
  }
}
