import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { PlatformController } from './platform.controller';
import { PlatformReadController } from './platform-read.controller';
import { PlatformReadRepository } from './platform-read.repository';

@Module({ imports: [DatabaseModule], controllers: [PlatformController, PlatformReadController],
  providers: [PlatformReadRepository] })
export class PlatformModule {}
