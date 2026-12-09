import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DatabaseModule } from '../database/database.module';
import { AccessGuard } from './access.guard';
import { AccessRepository } from './access.repository';
import { AuthController } from './auth.controller';
import { FactoryAccessController } from './factory-access.controller';
import { PlatformRepository } from '../platform/platform.repository';
import { SupabaseAuthService } from './supabase-auth.service';

@Module({
  imports: [DatabaseModule],
  controllers: [AuthController, FactoryAccessController],
  providers: [
    SupabaseAuthService, AccessRepository, PlatformRepository,
    { provide: APP_GUARD, useClass: AccessGuard },
  ],
  exports: [AccessRepository, PlatformRepository],
})
export class AuthModule {}
