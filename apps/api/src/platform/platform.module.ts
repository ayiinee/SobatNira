import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { PlatformController } from './platform.controller';
import { PlatformReadController } from './platform-read.controller';
import { PlatformReadRepository } from './platform-read.repository';
import { PlatformStatusService } from './platform-status.service';
import { UsageCaptureService } from './usage-capture.service';

@Module({ imports: [DatabaseModule], controllers: [PlatformController, PlatformReadController],
  providers: [PlatformReadRepository, PlatformStatusService, UsageCaptureService] })
export class PlatformModule {}
