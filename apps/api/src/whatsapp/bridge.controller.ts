import { Body, CanActivate, Controller, Headers, HttpCode, Injectable, Param, Post, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { Public } from '../auth/auth.decorators';
import { requireDispatchProtocol, requireUuid } from '../documents/contracts';
import { AdapterGuard } from '../documents/ocr-documents.module';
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
  constructor(private readonly outbox: Outbox, private readonly conversation: Conversation) {}

  @Post('messages')
  @HttpCode(200)
  receive(@Body() body: unknown) { return this.conversation.receive(body); }

  @Post('outbox/claim')
  @HttpCode(200)
  claim(@Headers('x-sobatnira-dispatch-protocol') version?: string) {
    requireDispatchProtocol(version);
    return this.outbox.claim();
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
