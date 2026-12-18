import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { OcrDocumentsModule } from '../documents/ocr-documents.module';
import { ProductionModule } from '../production/production.module';
import { Answers } from './answers';
import { Attachments } from './attachments';
import { WhatsAppBridgeController } from './bridge.controller';
import { Conversation } from './conversation';
import { FactoryStatusReader } from './factory-status';
import { WhatsAppLinks } from './links';
import { WhatsAppLinksController } from './links.controller';
import { Outbox } from './outbox';
import { Requests } from './requests';
import { WhatsAppSchedule } from './schedule';

@Module({
  imports: [AuthModule, DatabaseModule, OcrDocumentsModule, ProductionModule],
  controllers: [WhatsAppBridgeController, WhatsAppLinksController],
  providers: [Answers, Attachments, Conversation, FactoryStatusReader, Outbox, Requests, WhatsAppLinks, WhatsAppSchedule],
})
export class WhatsAppModule {}
