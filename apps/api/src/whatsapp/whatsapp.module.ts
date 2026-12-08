import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { OcrDocumentsModule } from '../documents/ocr-documents.module';
import { ProductionModule } from '../production/production.module';
import { Answers } from './answers';
import { WhatsAppBridgeController } from './bridge.controller';
import { FactoryStatusReader } from './factory-status';
import { WhatsAppLinks } from './links';
import { WhatsAppLinksController } from './links.controller';
import { Outbox } from './outbox';
import { WhatsAppSchedule } from './schedule';

@Module({
  imports: [DatabaseModule, OcrDocumentsModule, ProductionModule],
  controllers: [WhatsAppBridgeController, WhatsAppLinksController],
  providers: [Answers, FactoryStatusReader, Outbox, WhatsAppLinks, WhatsAppSchedule],
})
export class WhatsAppModule {}
