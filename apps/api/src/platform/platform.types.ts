export type PlatformRole = 'superadmin';
export type PlatformModuleKey = 'overview' | 'tenants' | 'users' | 'adoption' | 'ai-quality' | 'usage'
  | 'costs' | 'plans' | 'system' | 'audit' | 'support-access';

export const PLATFORM_ROLE_MODULES: Record<PlatformRole, readonly PlatformModuleKey[]> = {
  superadmin: ['overview', 'tenants', 'users', 'adoption', 'ai-quality', 'usage', 'costs', 'plans', 'system', 'audit', 'support-access'],
};

export interface PlatformAccess { userId: string; role: PlatformRole }

export interface PlatformAuditEvent {
  actorUserId: string;
  action: string;
  targetTenantId?: string;
  targetFactoryId?: string;
  reason?: string;
  metadata?: Record<string, unknown>;
}
