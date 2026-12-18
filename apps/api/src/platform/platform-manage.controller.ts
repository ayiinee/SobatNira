import { BadRequestException, Body, ConflictException, Controller, Headers, HttpCode, Param, Post, ServiceUnavailableException } from '@nestjs/common';
import { CurrentPlatformAdmin, PlatformOnly } from '../auth/auth.decorators';
import { SupabaseAuthService } from '../auth/supabase-auth.service';
import { PlatformManageRepository } from './platform-manage.repository';
import { parseUuid } from './platform-query';
import { PlatformAccess } from './platform.types';
import { idempotencyKey, optionalReason, requestHash, requiredReason, unwrap } from './platform-write';

type Payload = Record<string, unknown> | undefined;
const name = (raw: unknown): string => {
  const v = typeof raw === 'string' ? raw.trim() : '';
  if (v.length < 1 || v.length > 200) throw new BadRequestException('Nama tidak valid.');
  return v;
};
const strip = (result: { error?: string; ok?: unknown }): Record<string, unknown> => {
  const { ok: _ok, ...rest } = unwrap(result);
  return rest;
};

@Controller('platform')
export class PlatformManageController {
  constructor(private readonly repository: PlatformManageRepository, private readonly auth: SupabaseAuthService) {}

  @Post('tenants') @HttpCode(200) @PlatformOnly('tenants')
  async createTenant(@CurrentPlatformAdmin() admin: PlatformAccess, @Headers('idempotency-key') raw: string | undefined, @Body() body: Payload) {
    const key = idempotencyKey(raw), n = name(body?.name), reason = optionalReason(body?.reason);
    return strip(await this.repository.createTenant(admin.userId, key, requestHash('platform_create_tenant', [n, reason]), n, reason));
  }

  @Post('tenants/:id/factories') @HttpCode(200) @PlatformOnly('tenants')
  async createFactory(@CurrentPlatformAdmin() admin: PlatformAccess, @Headers('idempotency-key') raw: string | undefined,
    @Param('id') id: string, @Body() body: Payload) {
    const key = idempotencyKey(raw), tenant = parseUuid(id), n = name(body?.name), reason = optionalReason(body?.reason);
    return strip(await this.repository.createFactory(admin.userId, key, requestHash('platform_create_factory', [tenant, n, reason]), tenant, n, reason));
  }

  @Post('tenants/:id/suspend') @HttpCode(200) @PlatformOnly('tenants')
  async suspendTenant(@CurrentPlatformAdmin() admin: PlatformAccess, @Headers('idempotency-key') raw: string | undefined,
    @Param('id') id: string, @Body() body: Payload) {
    return this.setTenant(admin, raw, id, false, requiredReason(body?.reason));
  }

  @Post('tenants/:id/activate') @HttpCode(200) @PlatformOnly('tenants')
  async activateTenant(@CurrentPlatformAdmin() admin: PlatformAccess, @Headers('idempotency-key') raw: string | undefined,
    @Param('id') id: string, @Body() body: Payload) {
    return this.setTenant(admin, raw, id, true, optionalReason(body?.reason));
  }

  @Post('factories/:id/suspend') @HttpCode(200) @PlatformOnly('tenants')
  async suspendFactory(@CurrentPlatformAdmin() admin: PlatformAccess, @Headers('idempotency-key') raw: string | undefined,
    @Param('id') id: string, @Body() body: Payload) {
    return this.setFactory(admin, raw, id, false, requiredReason(body?.reason));
  }

  @Post('factories/:id/activate') @HttpCode(200) @PlatformOnly('tenants')
  async activateFactory(@CurrentPlatformAdmin() admin: PlatformAccess, @Headers('idempotency-key') raw: string | undefined,
    @Param('id') id: string, @Body() body: Payload) {
    return this.setFactory(admin, raw, id, true, optionalReason(body?.reason));
  }

  @Post('invitations') @HttpCode(200) @PlatformOnly('users')
  async invite(@CurrentPlatformAdmin() admin: PlatformAccess, @Headers('idempotency-key') raw: string | undefined, @Body() body: Payload) {
    const key = idempotencyKey(raw);
    const factory = parseUuid(typeof body?.factoryId === 'string' ? body.factoryId : '');
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('Email tidak valid.');
    const role = body?.role;
    if (role !== 'owner' && role !== 'admin') throw new BadRequestException('Peran tidak valid.');
    const reason = optionalReason(body?.reason);
    const action = 'platform_add_member';
    // The hash covers request inputs only, so the lookup below matches the one add_member stores later.
    const hash = requestHash(action, [factory, email, role, reason]);
    const stored = await this.repository.lookup(admin.userId, key, action, hash);
    // inviteSent is not stored with the response, so a replay reports false.
    if (stored) { const { userId, role: r, isActive } = unwrap(stored as { error?: string; userId: string; role: string; isActive: boolean }); return { userId, role: r, isActive, inviteSent: false }; }
    const found = await this.repository.findAuthUsers(email);
    if (found.length > 1) throw new ConflictException('Akun ambigu. Periksa Supabase Auth.');
    let userId = found[0], inviteSent = false;
    if (!userId) {
      if (process.env.PLATFORM_INVITES_ENABLED !== 'true')
        throw new ServiceUnavailableException('Pendaftaran akun baru belum diaktifkan. Gunakan akun Auth yang sudah ada.');
      // shortcut: if Auth succeeds but the database call fails, the Auth account stays without a membership;
      // retrying with the same key finds it in find_auth_user. Upgrade to an outbox if that gets noisy.
      userId = await this.auth.inviteByEmail(email);
      inviteSent = true;
    }
    const result = strip(await this.repository.addMember(admin.userId, key, hash, factory, userId, role, inviteSent, reason));
    return { userId: result.userId, role: result.role, isActive: result.isActive, inviteSent };
  }

  @Post('factories/:factoryId/members/:userId/deactivate') @HttpCode(200) @PlatformOnly('users')
  async deactivateMember(@CurrentPlatformAdmin() admin: PlatformAccess, @Headers('idempotency-key') raw: string | undefined,
    @Param('factoryId') factoryId: string, @Param('userId') userId: string, @Body() body: Payload) {
    return this.setMember(admin, raw, factoryId, userId, false, requiredReason(body?.reason));
  }

  @Post('factories/:factoryId/members/:userId/activate') @HttpCode(200) @PlatformOnly('users')
  async activateMember(@CurrentPlatformAdmin() admin: PlatformAccess, @Headers('idempotency-key') raw: string | undefined,
    @Param('factoryId') factoryId: string, @Param('userId') userId: string, @Body() body: Payload) {
    return this.setMember(admin, raw, factoryId, userId, true, optionalReason(body?.reason));
  }

  private async setTenant(admin: PlatformAccess, raw: string | undefined, id: string, active: boolean, reason: string | null) {
    const key = idempotencyKey(raw), tenant = parseUuid(id);
    return strip(await this.repository.setTenantActive(admin.userId, key,
      requestHash('platform_set_tenant_active', [tenant, active, reason]), tenant, active, reason));
  }

  private async setFactory(admin: PlatformAccess, raw: string | undefined, id: string, active: boolean, reason: string | null) {
    const key = idempotencyKey(raw), factory = parseUuid(id);
    return strip(await this.repository.setFactoryActive(admin.userId, key,
      requestHash('platform_set_factory_active', [factory, active, reason]), factory, active, reason));
  }

  private async setMember(admin: PlatformAccess, raw: string | undefined, factoryId: string, userId: string, active: boolean, reason: string | null) {
    const key = idempotencyKey(raw), factory = parseUuid(factoryId), user = parseUuid(userId);
    return strip(await this.repository.setMemberActive(admin.userId, key,
      requestHash('platform_set_member_active', [factory, user, active, reason]), factory, user, active, reason));
  }
}
