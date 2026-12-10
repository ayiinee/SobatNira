import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { PlatformController } from './platform.controller';
import { PlatformCostsController } from './platform-costs.controller';
import { PlatformCostsRepository } from './platform-costs.repository';
import { PlatformReadController } from './platform-read.controller';
import { PlatformReadRepository } from './platform-read.repository';
import { PlatformStatusService } from './platform-status.service';
import { UsageCaptureService } from './usage-capture.service';

@Module({ imports: [DatabaseModule], controllers: [PlatformController, PlatformReadController, PlatformCostsController],
  providers: [PlatformReadRepository, PlatformCostsRepository, PlatformStatusService, UsageCaptureService] })
export class PlatformModule {}
