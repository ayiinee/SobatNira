import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { OcrDocumentsModule } from '../documents/ocr-documents.module';
import { WhatsAppBridgeController } from './bridge.controller';
import { FactoryStatusReader } from './factory-status';
import { WhatsAppLinks } from './links';
import { WhatsAppLinksController } from './links.controller';
import { Outbox } from './outbox';
import { WhatsAppSchedule } from './schedule';

@Module({
  imports: [DatabaseModule, OcrDocumentsModule],
  controllers: [WhatsAppBridgeController, WhatsAppLinksController],
  providers: [FactoryStatusReader, Outbox, WhatsAppLinks, WhatsAppSchedule],
})
export class WhatsAppModule {}
