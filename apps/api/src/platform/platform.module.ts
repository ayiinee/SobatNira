import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { PlatformController } from './platform.controller';
import { PlatformCostsController } from './platform-costs.controller';
import { PlatformCostsRepository } from './platform-costs.repository';
import { PlatformManageController } from './platform-manage.controller';
import { PlatformManageRepository } from './platform-manage.repository';
import { PlatformPlansController } from './platform-plans.controller';
import { PlatformPlansRepository } from './platform-plans.repository';
import { PlatformReadController } from './platform-read.controller';
import { PlatformReadRepository } from './platform-read.repository';
import { PlatformStatusService } from './platform-status.service';
import { UsageCaptureService } from './usage-capture.service';

@Module({ imports: [DatabaseModule, AuthModule],
  controllers: [PlatformController, PlatformReadController, PlatformCostsController, PlatformManageController, PlatformPlansController],
  providers: [PlatformReadRepository, PlatformCostsRepository, PlatformManageRepository, PlatformPlansRepository, PlatformStatusService, UsageCaptureService] })
export class PlatformModule {}
