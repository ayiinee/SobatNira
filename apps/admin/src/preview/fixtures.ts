// Synthetic data for `npm run dev:preview` only; never imported by a production build.
import type {
  Adoption, AiQuality, AuditEntry, CostRate, Costs, FactoryUser, Invoice, Overview, Plan, PlatformSetting,
  QuotaItem, Revenue, SupportNote, SupportNoteDetail, SupportStatus, SystemStatus, Tenant, Usage,
} from '../api/types';

const NOW = '2026-12-13T08:00:00.000Z';
const MONTH = '2026-12';
const iso = (d: string) => `${d}T03:00:00.000Z`;

const tenants: Tenant[] = [
  ['t1', 'PG Sumber Manis', true, '2026-03-04', [['f1', 'Pabrik Sumber Manis 1', true], ['f2', 'Pabrik Sumber Manis 2', true]]],
  ['t2', 'PT Tebu Makmur', true, '2026-04-18', [['f3', 'Pabrik Tebu Makmur', true], ['f4', 'Pabrik Tebu Makmur Timur', true]]],
  ['t3', 'PG Lestari Nusantara', true, '2026-06-02', [['f5', 'Pabrik Lestari Utara', true]]],
  ['t4', 'KUD Tani Rejo', false, '2026-07-21', [['f6', 'Pabrik Tani Rejo', false]]],
  ['t5', 'PT Manis Sejahtera', true, '2026-10-05', [['f7', 'Pabrik Manis Sejahtera', true], ['f8', 'Pabrik Manis Sejahtera Selatan', false]]],
  ['t6', 'PG Cinta Tebu (uji coba)', true, '2026-11-24', [['f9', 'Pabrik Cinta Tebu', true]]],
].map(([id, name, isActive, d, fs]) => ({
  id: id as string, name: name as string, isActive: isActive as boolean, createdAt: iso(d as string),
  lastApprovedAt: isActive ? iso('2026-12-11') : null, memberCount: 4,
  factories: (fs as [string, string, boolean][]).map(([fid, fname, fa]) => ({
    id: fid, name: fname, isActive: fa, lastApprovedAt: fa ? iso('2026-12-10') : null,
    inactive: fid === 'f2', accessMismatches: fid === 'f3' ? 2 : 0,
  })),
}));
const factories = tenants.flatMap((t) => t.factories.map((f) => ({ ...f, tenantId: t.id, tenantName: t.name })));

const plans: Plan[] = [
  { id: 'p1', code: 'STARTER', name: 'Starter', noteQuota: 500, aiReportQuota: 20, monthlyPrice: '1500000', overageNotePrice: '2500', isActive: true },
  { id: 'p2', code: 'PRO', name: 'Pro', noteQuota: 2000, aiReportQuota: 100, monthlyPrice: '4500000', overageNotePrice: '2000', isActive: true },
  { id: 'p3', code: 'LEGACY', name: 'Paket lama', noteQuota: 300, aiReportQuota: 10, monthlyPrice: '900000', overageNotePrice: '3000', isActive: false },
];

const quota: QuotaItem[] = factories.map((f, i) => {
  const plan = i === 8 ? null : plans[i % 2];
  const used = [2350, 1700, 420, 0, 300, 90, 1810, 0, 12][i];
  const q = plan?.noteQuota ?? null;
  return {
    tenantId: f.tenantId, tenantName: f.tenantName, factoryId: f.id, factoryName: f.name,
    plan: plan && { id: plan.id, code: plan.code, name: plan.name }, status: plan ? 'ACTIVE' : null,
    notes: { used, quota: q }, aiReports: { used: Math.round(used / 40), quota: plan?.aiReportQuota ?? null },
    overageNotes: q && used > q ? used - q : 0,
    level: q === null ? null : used > q ? 'EXCEEDED' : used >= q * 0.85 ? 'WARNING' : null,
  };
});

const invoices: Invoice[] = [
  ['i1', 'INV-2026-11-001', 'f1', '2026-11', '4500000', 'PAID', '2026-11-30', '2026-12-03'],
  ['i2', 'INV-2026-11-002', 'f3', '2026-11', '1500000', 'ISSUED', '2026-10-15', null], // late
  ['i3', 'INV-2026-11-003', 'f5', '2026-11', '4500000', 'ISSUED', '2026-12-01', null],
  ['i4', 'INV-2026-12-001', 'f1', '2026-12', '4500000', 'DRAFT', null, null],
  ['i5', 'INV-2026-10-001', 'f7', '2026-10', '1500000', 'VOID', '2026-10-31', null],
].map(([id, number, fid, period, amount, status, issued, paid]) => {
  const f = factories.find((x) => x.id === fid)!;
  return {
    id, number, tenantId: f.tenantId, tenantName: f.tenantName, factoryId: f.id, factoryName: f.name, period, amount,
    status, issuedAt: issued && iso(issued), paidAt: paid && iso(paid), note: null,
  } as Invoice;
});

const rates: CostRate[] = [
  ['PHOTO', '15'], ['OCR_PAGE', '120'], ['GEMINI_CALL', '45'], ['GEMINI_TOKENS', '0.002'], ['STORAGE_GB_DAY', '300'],
].map(([kind, unitCost]) => ({
  kind, unitCost, currency: 'IDR', effectiveFrom: '2026-01-01', createdAt: iso('2026-01-01'), createdBy: 'tim@example.com', current: true,
})); // WHATSAPP_MESSAGE has no rate on purpose

const KINDS = ['PHOTO', 'OCR_PAGE', 'GEMINI_CALL', 'WHATSAPP_MESSAGE'];
const settings: PlatformSetting[] = [
  ['inactive_factory_days', 14], ['photos_per_note_alarm', 3], ['stuck_job_minutes', 30], ['quota_warning_percent', 85],
].map(([key, value]) => ({ key: key as string, value: value as number, updatedAt: iso('2026-11-02'), updatedBy: 'tim@example.com' }));

const audit: AuditEntry[] = [
  ['a1', 'tenant.create', 't6', null, 'Pendaftaran uji coba', '2026-11-24'],
  ['a2', 'tenant.suspend', 't4', null, 'Tagihan tertunggak', '2026-12-02'],
  ['a3', 'invoice.update', 't2', 'f3', null, '2026-12-05'],
  ['a4', 'setting.update', null, null, 'Sesuaikan ambang kuota', '2026-12-08'],
].map(([id, action, tid, fid, reason, d]) => ({
  id, actorEmail: 'tim@example.com', action, targetTenantId: tid, targetFactoryId: fid, reason, metadata: {}, createdAt: iso(d as string),
} as AuditEntry));

const months = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];

function overview(): Overview {
  const last = revenue.months[revenue.months.length - 1]; // keep Overview in step with Revenue
  return {
    month: MONTH, from: '2026-12-01', to: '2026-12-31', weeklyActiveFactories: 6, approvedNotes: 5420,
    approvedWithoutCorrection: 4310, noCorrectionShare: 0.795, variableCost: '1850000', costPerNote: '341', missingRates: ['WHATSAPP_MESSAGE'],
    quota: { exceeded: 1, warning: 2, noPlan: 1, total: factories.length },
    revenue: { mrr: last.mrr, payingTenants: last.payingTenants, logoChurn: last.logoChurn, nrr: last.nrr },
  };
}

const revenue: Revenue = {
  from: '2026-07', to: MONTH, currency: 'IDR',
  months: months.map((month, i) => ({
    month, mrr: String(9000000 + i * 2400000), payingTenants: 2 + Math.floor(i / 2), churnedTenants: i === 4 ? 1 : 0,
    logoChurn: i === 0 ? null : i === 4 ? 0.2 : 0, nrr: i === 0 ? null : 1 + i * 0.01,
  })),
  tenants: tenants.slice(0, 5).map((t, i) => ({
    tenantId: t.id, tenantName: t.name, mrr: String(4500000 - i * 700000), invoiced: String(4500000 - i * 700000),
    variableCost: String(600000 - i * 90000), grossMargin: String(3900000 - i * 610000),
  })),
};

const adoption: Adoption = {
  weeklyActiveFactories: 6, from: '2026-11-13', to: '2026-12-13',
  factories: factories.map((f, i) => ({
    factoryId: f.id, factoryName: f.name, tenantId: f.tenantId, tenantName: f.tenantName,
    photos: 900 - i * 90, drafts: 800 - i * 85, revisedByAdmin: 120 - i * 10, approved: 700 - i * 80,
    medianMinutesToApprove: i === 5 ? null : 12 + i, agentReports: 20 - i, totalReports: 30 - i, ownerAgentSessions: 40 - i * 4,
    activationDays: i === 8 ? null : 5 + i, lastApprovedAt: i === 5 || i === 7 ? null : iso('2026-12-10'), inactive: i === 5 || i === 7,
  })),
};

const aiQuality: AiQuality = {
  approved: 5420, approvedWithoutCorrection: 4310, adminCorrected: 820, operatorCorrected: 290,
  topCorrectedFields: [
    { documentType: 'NOTA_TEBU', path: 'berat_bersih', admin: 210, operator: 64 },
    { documentType: 'NOTA_TEBU', path: 'nama_petani', admin: 150, operator: 41 },
    { documentType: 'NOTA_BATCH', path: 'tanggal', admin: 90, operator: 28 },
  ],
  attempts: 6100, failedAttempts: 180, failedJobs: 12, latencyP50Ms: 2400, latencyP95Ms: 7800, geminiFallbackShare: 0.08,
  photosPerApprovedNote: 3.4, photosAlarm: true, factoriesOverPhotoAlarm: [{ factoryId: 'f3', factoryName: 'Pabrik Tebu Makmur', photosPerNote: 4.1 }],
  from: '2026-11-13', to: '2026-12-13',
};

const usage: Usage = {
  month: MONTH, capturedAt: NOW,
  items: factories.flatMap((f, i) => KINDS.map((kind, k) => ({
    factoryId: f.id, factoryName: f.name, tenantId: f.tenantId, tenantName: f.tenantName, kind, quantity: (900 - i * 80) * (k + 1), events: 300 - i * 20,
  }))),
  trend: months.flatMap((month, i) => KINDS.map((kind, k) => ({ month, kind, quantity: (3000 + i * 500) * (k + 1) }))),
};

const costs: Costs = {
  month: MONTH, currency: 'IDR',
  items: factories.slice(0, 7).map((f, i) => ({
    tenantId: f.tenantId, tenantName: f.tenantName, factoryId: f.id, factoryName: f.name,
    approvedNotes: 900 - i * 100, variableCost: String(300000 - i * 30000), costPerNote: String(330 + i * 10),
    byKind: KINDS.map((kind) => ({ kind, quantity: 1000 + i, cost: kind === 'WHATSAPP_MESSAGE' ? null : String(90000 - i * 5000) })),
    missingRates: ['WHATSAPP_MESSAGE'],
  })),
  totals: { approvedNotes: 5420, variableCost: '1850000', costPerNote: '341', missingRates: ['WHATSAPP_MESSAGE'] },
};

const systemStatus: SystemStatus = {
  checkedAt: NOW,
  services: [
    { service: 'supabase', status: 'ok', durationMs: 120, message: '' },
    { service: 'postgresql', status: 'ok', durationMs: 45, message: '' },
    { service: 'r2', status: 'ok', durationMs: 210, message: '' },
    { service: 'redis', status: 'not_configured', durationMs: 0, message: 'Belum diatur' },
    { service: 'fastapi', status: 'failed', durationMs: 5000, message: 'Waktu tunggu habis' },
  ],
  queues: {
    ocr: { queued: 14, processing: 3, stuck: 2, failedRecent: [{ jobId: 'job-1', at: iso('2026-12-12'), errorCode: 'OCR_TIMEOUT' }] },
    whatsapp: { queued: 5, stuck: 0, lastSentAt: iso('2026-12-13') },
    reports: { queued: 2, stuck: 1, failedRecent: [{ reportId: 'rep-1', at: iso('2026-12-11') }] },
  },
};

const defaultUsers = (): FactoryUser[] => [
  { kind: 'member', id: 'u1', display: 'owner@example.com', role: 'owner', isActive: true, reviewActive: true, lastActivityAt: iso('2026-12-12'), mismatch: false },
  { kind: 'member', id: 'u2', display: 'admin@example.com', role: 'admin', isActive: true, reviewActive: false, lastActivityAt: iso('2026-12-10'), mismatch: true },
  { kind: 'operator', id: 'u3', display: 'Operator timbang', role: 'operator', isActive: false, reviewActive: null, lastActivityAt: null, mismatch: false },
];

const supportState: SupportStatus = {
  factoryName: 'Pabrik Sumber Manis 1', tenantName: 'PG Sumber Manis',
  active: { id: 's1', grantedBy: 'owner@example.com', grantedAt: iso('2026-12-12'), expiresAt: iso('2026-12-19'), duration: '7d' },
  requests: [{ id: 'r1', requestedBy: 'tim@example.com', reason: 'Cek nota yang selisih', status: 'APPROVED', createdAt: iso('2026-12-11'), expiresAt: iso('2026-12-14'), decidedAt: iso('2026-12-12') }],
};
const usersByFactory = new Map<string, FactoryUser[]>();
const usersOf = (fid: string) => {
  if (!usersByFactory.has(fid)) usersByFactory.set(fid, defaultUsers());
  return usersByFactory.get(fid)!;
};
const notes = { items: [
  { id: 'n1', document_id: 'd1', status: 'VALIDATED', document_type: 'NOTA_TEBU', revision_id: 'rv1', version: 2, received_at: iso('2026-12-11'), sender_name: 'Pak Budi', issue_count: 1, media_asset_id: null },
] as SupportNote[], page: 1, page_size: 20 };
const noteDetail: SupportNoteDetail = {
  id: 'n1', status: 'VALIDATED', document_type: 'NOTA_TEBU', version: 2, extraction: { berat_bersih: 12450, nama_petani: 'Pak Budi' },
  revisions: [{ id: 'rv1', version: 2, media_asset_id: null, created_at: iso('2026-12-11'), confirmed_by: 'admin@example.com' }],
};

const me = () => ({
  userId: 'preview-user', role: 'superadmin' as const,
  modules: ['overview', 'tenants', 'users', 'adoption', 'ai-quality', 'usage', 'costs', 'plans', 'system', 'audit', 'support-access'],
});

const notFound = () => Object.assign(new Error('Not found'), { status: 404 });

export function previewResponse(method: 'GET' | 'PUT' | 'POST', pathWithQuery: string, body?: unknown): unknown {
  const path = pathWithQuery.split('?')[0];
  const b = (body ?? {}) as Record<string, unknown>;
  let m: RegExpMatchArray | null;

  if (method === 'GET') {
    if (path === '/platform/me') return me();
    if (path === '/platform/overview') return overview();
    if (path === '/platform/metrics/revenue') return revenue;
    if (path === '/platform/metrics/adoption') return adoption;
    if (path === '/platform/metrics/ai-quality') return aiQuality;
    if (path === '/platform/usage') return usage;
    if (path === '/platform/costs') return costs;
    if (path === '/platform/cost-rates') return { items: rates };
    if (path === '/platform/tenants') return { items: tenants, nextCursor: null };
    if ((m = path.match(/^\/platform\/tenants\/([^/]+)$/))) {
      const t = tenants.find((x) => x.id === m![1]);
      if (t) return t;
    }
    if (/^\/platform\/factories\/[^/]+\/users$/.test(path)) return { items: usersOf(path.split('/')[3]) };
    if (/^\/platform\/factories\/[^/]+\/support$/.test(path)) return supportState;
    if (/^\/platform\/(factories\/[^/]+\/support|support\/[^/]+)\/notes$/.test(path)) return notes;
    if (/^\/platform\/support\/[^/]+\/notes\/[^/]+$/.test(path)) return noteDetail;
    if (/^\/platform\/support\/[^/]+\/(production|profit)-report$/.test(path)) return { month: MONTH, total: 0 };
    if (path === '/platform/plans') return { items: plans };
    if (path === '/platform/quota') return { month: MONTH, items: quota };
    if (path === '/platform/invoices') return { items: invoices };
    if (path === '/platform/settings') return { items: settings };
    if (path === '/platform/system/status') return systemStatus;
    if (path === '/platform/audit') return { items: audit, nextCursor: null };
    throw notFound();
  }

  return write(method, path, b);
}

function findOr404<T>(x: T | undefined): T { if (!x) throw notFound(); return x; }
const setActive = (path: string, on: boolean, kind: 'tenants' | 'factories') => {
  const id = path.split('/')[3];
  if (kind === 'tenants') findOr404(tenants.find((t) => t.id === id)).isActive = on;
  else findOr404(tenants.flatMap((t) => t.factories).find((f) => f.id === id)).isActive = on;
  return { ok: true };
};

function write(method: 'PUT' | 'POST', path: string, b: Record<string, unknown>): unknown {
  let m: RegExpMatchArray | null;
  const key = `${method} ${path}`;
  if (key === 'POST /platform/tenants') {
    const id = `t${tenants.length + 1}`;
    tenants.push({ id, name: String(b.name ?? 'Tenant baru'), isActive: true, createdAt: NOW, lastApprovedAt: null, factories: [], memberCount: 0 });
    return { id };
  }
  if ((m = key.match(/^POST \/platform\/tenants\/([^/]+)\/(suspend|activate)$/))) return setActive(path, m[2] === 'activate', 'tenants');
  if ((m = key.match(/^POST \/platform\/factories\/([^/]+)\/(suspend|activate)$/))) return setActive(path, m[2] === 'activate', 'factories');
  if ((m = key.match(/^POST \/platform\/tenants\/([^/]+)\/factories$/))) {
    const t = findOr404(tenants.find((x) => x.id === m![1]));
    const id = `f${factories.length + 1}`;
    const f = { id, name: String(b.name ?? 'Pabrik baru'), isActive: true, lastApprovedAt: null,
      inactive: true, accessMismatches: 0 };
    t.factories.push(f);
    factories.push({ ...f, tenantId: t.id, tenantName: t.name });
    return { id };
  }
  if ((m = key.match(/^POST \/platform\/factories\/([^/]+)\/members\/([^/]+)\/(activate|deactivate)$/))) {
    findOr404(usersOf(m[1]).find((u) => u.id === m![2])).isActive = m[3] === 'activate';
    return { ok: true };
  }
  if (key === 'POST /platform/invitations') {
    const fid = String(b.factoryId);
    const t = findOr404(tenants.find((x) => x.factories.some((f) => f.id === fid)));
    usersOf(fid).push({ kind: 'member', id: `u${Date.now()}`, display: String(b.email), role: String(b.role), isActive: true, reviewActive: null, lastActivityAt: null, mismatch: false });
    t.memberCount = (t.memberCount ?? 0) + 1;
    return { inviteSent: true };
  }
  if ((m = key.match(/^POST \/platform\/factories\/([^/]+)\/subscriptions$/))) {
    const q = findOr404(quota.find((x) => x.factoryId === m![1]));
    const plan = findOr404(plans.find((x) => x.id === b.planId));
    q.plan = { id: plan.id, code: plan.code, name: plan.name };
    q.status = String(b.status);
    q.notes.quota = plan.noteQuota; q.aiReports.quota = plan.aiReportQuota;
    return { ok: true };
  }
  if (key === 'POST /platform/plans') {
    const id = `p${plans.length + 1}`;
    plans.push({ id, ...planFields(b), isActive: true });
    return { id };
  }
  if ((m = key.match(/^PUT \/platform\/plans\/([^/]+)$/))) {
    const i = plans.findIndex((x) => x.id === m![1]);
    if (i < 0) throw notFound();
    plans[i] = { ...plans[i], ...planFields(b), isActive: Boolean(b.isActive) };
    return plans[i];
  }
  if ((m = key.match(/^PUT \/platform\/settings\/([^/]+)$/))) {
    const st = findOr404(settings.find((x) => x.key === m![1]));
    st.value = Number(b.value); st.updatedAt = NOW; st.updatedBy = 'tim@example.com';
    return st;
  }
  if (key === 'PUT /platform/cost-rates') {
    for (const r of rates) if (r.kind === b.kind) r.current = false;
    rates.push({ kind: String(b.kind), unitCost: String(b.unitCost), currency: 'IDR', effectiveFrom: String(b.effectiveFrom), createdAt: NOW, createdBy: 'tim@example.com', current: true });
    return { ok: true };
  }
  if (key === 'POST /platform/invoices') {
    const f = findOr404(factories.find((x) => x.id === b.factoryId));
    const number = `INV-${String(b.period)}-${String(invoices.length + 1).padStart(3, '0')}`;
    invoices.push({ id: `i${invoices.length + 1}`, number, tenantId: f.tenantId, tenantName: f.tenantName, factoryId: f.id, factoryName: f.name,
      period: String(b.period), amount: String(b.amount), status: 'DRAFT', issuedAt: null, paidAt: null, note: (b.note as string) ?? null });
    return { invoiceId: invoices[invoices.length - 1].id, number };
  }
  if ((m = key.match(/^PUT \/platform\/invoices\/([^/]+)$/))) {
    const inv = findOr404(invoices.find((x) => x.id === m![1]));
    if (b.status) inv.status = b.status as Invoice['status'];
    if (b.amount) inv.amount = String(b.amount);
    if (b.status === 'ISSUED') inv.issuedAt = NOW;
    if (b.status === 'PAID') inv.paidAt = NOW;
    return inv;
  }
  if ((m = key.match(/^POST \/platform\/factories\/([^/]+)\/support-requests$/))) {
    supportState.requests.unshift({ id: `r${supportState.requests.length + 1}`, requestedBy: 'tim@example.com', reason: String(b.reason), status: 'PENDING', createdAt: NOW, expiresAt: '2026-12-16T08:00:00.000Z', decidedAt: null });
    return { ok: true };
  }
  throw notFound();
}

const planFields = (b: Record<string, unknown>) => ({
  code: String(b.code), name: String(b.name), noteQuota: Number(b.noteQuota), aiReportQuota: Number(b.aiReportQuota),
  monthlyPrice: String(b.monthlyPrice), overageNotePrice: String(b.overageNotePrice),
});
