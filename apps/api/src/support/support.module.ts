import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { OcrDocumentsModule } from '../documents/ocr-documents.module';
import { ImageCacheModule } from '../evidence/image-cache.module';
import { ProductionModule } from '../production/production.module';
import { SupportOwnerController } from './support-owner.controller';
import { SupportPlatformController } from './support-platform.controller';
import { SupportRepository } from './support.repository';

@Module({
  imports: [DatabaseModule, AuthModule, OcrDocumentsModule, ImageCacheModule, ProductionModule],
  controllers: [SupportOwnerController, SupportPlatformController],
  providers: [SupportRepository],
})
export class SupportModule {}
