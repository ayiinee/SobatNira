import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { OcrDocumentsModule } from '../documents/ocr-documents.module';
import { FactoryStatusReader } from './factory-status';
import { WhatsAppLinks } from './links';
import { WhatsAppLinksController } from './links.controller';

@Module({
  imports: [DatabaseModule, OcrDocumentsModule],
  controllers: [WhatsAppLinksController],
  providers: [FactoryStatusReader, WhatsAppLinks],
})
export class WhatsAppModule {}
