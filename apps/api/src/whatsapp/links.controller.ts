import { Body, Controller, Delete, Get, Header, Patch, Post } from '@nestjs/common';
import { CurrentFactory, FactoryRoles } from '../auth/auth.decorators';
import { FactoryAccess } from '../auth/auth.types';
import { WhatsAppLinks } from './links';

/** "WhatsApp saya": every member manages only their own number. */
@Controller('tenants/:tenantId/factories/:factoryId/whatsapp-link')
@FactoryRoles('admin', 'owner')
export class WhatsAppLinksController {
  constructor(private readonly links: WhatsAppLinks) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  own(@CurrentFactory() access: FactoryAccess) { return this.links.own(access); }

  @Post()
  @Header('Cache-Control', 'private, no-store')
  issue(@CurrentFactory() access: FactoryAccess, @Body() body: unknown) { return this.links.issue(access, body); }

  @Patch()
  change(@CurrentFactory() access: FactoryAccess, @Body() body: unknown) { return this.links.change(access, body); }

  @Delete()
  remove(@CurrentFactory() access: FactoryAccess) { return this.links.remove(access); }
}
