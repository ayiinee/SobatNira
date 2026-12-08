import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { WhatsAppLinks } from './links';
import { WhatsAppLinksController } from './links.controller';

@Module({
  imports: [DatabaseModule],
  controllers: [WhatsAppLinksController],
  providers: [WhatsAppLinks],
})
export class WhatsAppModule {}
