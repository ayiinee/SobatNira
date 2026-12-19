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

export interface TenantFactory {
  id: string; name: string; isActive: boolean; lastApprovedAt: string | null;
  inactive: boolean; accessMismatches: number; // migration 057
}
export interface Tenant {
  id: string; name: string; isActive: boolean; createdAt: string; lastApprovedAt: string | null;
  factories: TenantFactory[];
}
export interface FactoryUser {
  kind: 'member' | 'operator'; id: string; display: string; role: string; isActive: boolean;
  reviewActive: boolean | null; lastActivityAt: string | null; mismatch: boolean;
}
export interface AuditEntry {
  id: string; actorEmail: string | null; action: string; targetTenantId: string | null;
  targetFactoryId: string | null; reason: string | null; metadata: Record<string, unknown>; createdAt: string;
}

export const COST_KINDS = ['PHOTO', 'OCR_PAGE', 'GEMINI_CALL', 'GEMINI_TOKENS', 'WHATSAPP_MESSAGE', 'STORAGE_GB_DAY'] as const;
export type CostKind = (typeof COST_KINDS)[number];
export interface CostRate {
  kind: string; unitCost: string; currency: string; effectiveFrom: string; createdAt: string;
  createdBy: string | null; current: boolean;
}
