import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DatabaseModule } from '../database/database.module';
import { AccessGuard } from './access.guard';
import { AccessRepository } from './access.repository';
import { AuthController } from './auth.controller';
import { FactoryAccessController } from './factory-access.controller';
import { PlatformRepository } from '../platform/platform.repository';
import { PlatformRateLimiter } from '../platform/platform-rate-limit';
import { SupabaseAuthService } from './supabase-auth.service';

@Module({
  imports: [DatabaseModule],
  controllers: [AuthController, FactoryAccessController],
  providers: [
    SupabaseAuthService, AccessRepository, PlatformRepository,
    { provide: PlatformRateLimiter, useFactory: () => new PlatformRateLimiter(120, 60_000) },
    { provide: APP_GUARD, useClass: AccessGuard },
  ],
  exports: [SupabaseAuthService, AccessRepository, PlatformRepository, PlatformRateLimiter],
})
export class AuthModule {}
