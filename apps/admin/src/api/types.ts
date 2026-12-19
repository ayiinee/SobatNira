// Hand-copied from apps/api (platform.types.ts, migration 049, platform-read.controller.ts); keep in sync.
export interface TenantFactory {
  id: string; name: string; isActive: boolean; lastApprovedAt: string | null;
  inactive: boolean; accessMismatches: number; // migration 057
}
export interface Tenant {
  id: string; name: string; isActive: boolean; createdAt: string; lastApprovedAt: string | null;
  factories: TenantFactory[];
  memberCount?: number; // detail only
}
export interface FactoryUser {
  kind: 'member' | 'operator'; id: string; display: string; role: string; isActive: boolean;
  reviewActive: boolean | null; lastActivityAt: string | null; mismatch: boolean;
}
export interface AuditEntry {
  id: string; actorEmail: string | null; action: string; targetTenantId: string | null;
  targetFactoryId: string | null; reason: string | null; metadata: Record<string, unknown>; createdAt: string;
}
export type Page<T> = { items: T[]; nextCursor: string | null };

export interface AdoptionFactory {
  factoryId: string; factoryName: string; tenantId: string; tenantName: string;
  photos: number; drafts: number; revisedByAdmin: number; approved: number;
  medianMinutesToApprove: number | null;
  agentReports: number; totalReports: number; ownerAgentSessions: number;
  activationDays: number | null; lastApprovedAt: string | null; inactive: boolean;
}
export interface Adoption { weeklyActiveFactories: number; factories: AdoptionFactory[]; from: string; to: string }

export interface AiQuality {
  approved: number; approvedWithoutCorrection: number; adminCorrected: number; operatorCorrected: number;
  topCorrectedFields: { documentType: string; path: string; admin: number; operator: number }[];
  attempts: number; failedAttempts: number; failedJobs: number;
  latencyP50Ms: number | null; latencyP95Ms: number | null; geminiFallbackShare: number | null;
  photosPerApprovedNote: number | null; photosAlarm: boolean;
  factoriesOverPhotoAlarm: { factoryId: string; factoryName: string; photosPerNote: number }[];
  from: string; to: string;
}

export interface ConnectionResult {
  service: 'supabase' | 'postgresql' | 'r2' | 'redis' | 'fastapi';
  status: 'ok' | 'failed' | 'not_configured';
  durationMs: number;
  message: string;
}
export interface Queues {
  // ocr is null when the OCR tables are absent
  ocr: { queued: number; processing: number; stuck: number;
    failedRecent: { jobId: string; at: string; errorCode: string | null }[] } | null;
  whatsapp: { queued: number; stuck: number; lastSentAt: string | null };
  reports: { queued: number; stuck: number; failedRecent: { reportId: string; at: string }[] };
}
export interface SystemStatus { checkedAt: string; services: ConnectionResult[]; queues: Queues }

export interface UsageItem {
  factoryId: string; factoryName: string; tenantId: string; tenantName: string;
  kind: string; quantity: number; events: number;
}
export interface Usage {
  month: string; capturedAt: string | null; items: UsageItem[];
  trend: { month: string; kind: string; quantity: number }[];
}

export interface CostByKind { kind: string; quantity: number; cost: string | null }
export interface CostItem {
  approvedNotes: number; variableCost: string | null; costPerNote: string | null;
  byKind: CostByKind[]; missingRates: string[];
}
export interface Costs {
  month: string; currency: 'IDR';
  items: (CostItem & { tenantId: string; tenantName: string; factoryId: string; factoryName: string })[];
  totals: Omit<CostItem, 'byKind'>;
}
export interface CostRate {
  kind: string; unitCost: string; currency: string; effectiveFrom: string; createdAt: string;
  createdBy: string | null; current: boolean;
}

export interface Plan {
  id: string; code: string; name: string; noteQuota: number; aiReportQuota: number;
  monthlyPrice: string; overageNotePrice: string; isActive: boolean;
}
export type QuotaLevel = 'WARNING' | 'EXCEEDED' | null;
export interface QuotaItem {
  tenantId: string; tenantName: string; factoryId: string; factoryName: string;
  plan: { id: string; code: string; name: string } | null; status: string | null;
  notes: { used: number; quota: number | null }; aiReports: { used: number; quota: number | null };
  overageNotes: number; level: QuotaLevel;
}
export interface Invoice {
  id: string; number: string; tenantId: string; tenantName: string; factoryId: string; factoryName: string;
  period: string; amount: string; status: 'DRAFT' | 'ISSUED' | 'PAID' | 'VOID';
  issuedAt: string | null; paidAt: string | null; note: string | null;
}
export interface PlatformSetting { key: string; value: number; updatedAt: string | null; updatedBy: string | null }

export interface SupportRequest {
  id: string; requestedBy: string | null; reason: string; status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';
  createdAt: string; expiresAt: string; decidedAt: string | null;
}
export interface SupportStatus {
  factoryName: string | null; tenantName: string | null;
  active: { id: string; grantedBy: string | null; grantedAt: string; expiresAt: string; duration: '24h' | '7d' } | null;
  requests: SupportRequest[];
}
// Rows of the owner's review queue (GET /api/v1/mobile/review-tasks), read through support access.
export interface SupportNote {
  id: string; document_id: string; status: string; document_type: string; revision_id: string; version: number;
  received_at: string; sender_name: string | null; issue_count: number; media_asset_id: string | null;
}
export interface SupportNoteDetail {
  id: string; status: string; document_type: string; version: number; extraction: unknown;
  revisions: { id: string; version: number; media_asset_id: string | null; created_at: string; confirmed_by: string | null }[];
}

export interface Overview {
  month: string; from: string; to: string;
  weeklyActiveFactories: number; approvedNotes: number; approvedWithoutCorrection: number;
  noCorrectionShare: number | null; variableCost: string; costPerNote: string | null; missingRates: string[];
  quota: { exceeded: number; warning: number; noPlan: number; total: number };
  revenue: { mrr: string; payingTenants: number; logoChurn: number | null; nrr: number | null };
}
export interface RevenueMonth {
  month: string; mrr: string; payingTenants: number; churnedTenants: number; logoChurn: number | null; nrr: number | null;
}
export interface RevenueTenant {
  tenantId: string; tenantName: string; mrr: string; invoiced: string; variableCost: string; grossMargin: string;
}
export interface Revenue { from: string; to: string; currency: 'IDR'; months: RevenueMonth[]; tenants: RevenueTenant[] }
