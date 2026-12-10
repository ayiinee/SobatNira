import { CanActivate, ExecutionContext, ForbiddenException, HttpException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AccessRepository } from './access.repository';
import { ACCESS_POLICY, AccessPolicy } from './auth.decorators';
import { SecurityRequest, UUID_PATTERN } from './auth.types';
import { SupabaseAuthService } from './supabase-auth.service';
import { BACKEND_CONFIG, BackendConfig } from '../config/backend.config';
import { verifiedUser } from './factory-principal';
import { PlatformRepository } from '../platform/platform.repository';
import { PlatformRateLimiter } from '../platform/platform-rate-limit';
import { PLATFORM_ROLE_MODULES } from '../platform/platform.types';

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: SupabaseAuthService,
    private readonly access: AccessRepository,
    private readonly platform: PlatformRepository,
    private readonly platformLimiter: PlatformRateLimiter,
    @Inject(BACKEND_CONFIG) private readonly config: BackendConfig,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const policy = this.reflector.getAllAndOverride<AccessPolicy>(ACCESS_POLICY, [
      context.getHandler(), context.getClass(),
    ]);
    if (policy?.kind === 'public') return true;
    const request = context.switchToHttp().getRequest<SecurityRequest>();
    const headers = request.headers as Record<string, string | undefined>;
    const devRole = headers['x-dev-role'];
    if (!this.config.factoryAssertionKey && policy?.kind === 'factory' && this.config.environment === 'development' && process.env.SOBATNIRA_MODE !== 'connected' &&
        !request.params.tenantId && !request.params.factoryId && headers['x-dev-user-id'] &&
        headers['x-dev-tenant-id'] && headers['x-dev-factory-id'] && devRole) {
      if ((devRole !== 'admin' && devRole !== 'owner') || !policy.roles.includes(devRole)) {
        throw new ForbiddenException('Role tidak memiliki akses.');
      }
      request.authUser = { id: headers['x-dev-user-id'], aal: 'aal1' };
      request.factoryAccess = { userId: headers['x-dev-user-id'], tenantId: headers['x-dev-tenant-id'], tenantName: 'Development', factoryId: headers['x-dev-factory-id'], factoryName: 'Development', role: devRole };
      return true;
    }
    const authorization = request.headers.authorization;
    const match = typeof authorization === 'string' ? /^Bearer ([^\s,]+)$/i.exec(authorization) : null;
    if (!match) throw new UnauthorizedException('Gunakan Authorization: Bearer <access_token>.');
    request.authUser = await this.auth.verifyAccessToken(match[1]);
    verifiedUser(request.authUser.id);
    if (policy?.kind === 'identity') return true;
    if (policy?.kind === 'platform') {
      if (request.authUser.aal !== 'aal2') throw new ForbiddenException('Sesi superadmin memerlukan verifikasi MFA.');
      const platformAccess = await this.platform.findPlatformAccess(request.authUser.id);
      if (!platformAccess) throw new ForbiddenException('Akses superadmin tidak diizinkan.');
      if (!PLATFORM_ROLE_MODULES[platformAccess.role]?.includes(policy.module)) {
        throw new ForbiddenException('Akses modul superadmin tidak diizinkan.');
      }
      if (!this.platformLimiter.take(platformAccess.userId)) {
        throw new HttpException('Terlalu banyak permintaan. Coba lagi sebentar.', 429);
      }
      request.platformAccess = platformAccess;
      return true;
    }
    // Fail closed for new routes until their access policy is explicitly declared.
    if (policy?.kind !== 'factory' || policy.roles.length === 0) {
      throw new ForbiddenException('Kebijakan akses endpoint belum ditetapkan.');
    }
    const { tenantId, factoryId } = request.params;
    if (!tenantId || !factoryId || !UUID_PATTERN.test(tenantId) || !UUID_PATTERN.test(factoryId)) {
      throw new ForbiddenException('Akses tenant atau pabrik tidak diizinkan.');
    }
    verifiedUser(request.authUser.id,factoryId);
    const membership = await this.access.findFactoryAccess(request.authUser.id, tenantId, factoryId);
    if (!membership || !policy.roles.includes(membership.role)) {
      throw new ForbiddenException('Akses tenant, pabrik atau role tidak diizinkan.');
    }
    request.factoryAccess = membership;
    return true;
  }
}
