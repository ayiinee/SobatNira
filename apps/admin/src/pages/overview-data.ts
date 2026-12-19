import type { Adoption, AiQuality, Costs, Invoice, QuotaItem, SystemStatus } from '../api/types';
import { fmtNumber, fmtRupiah } from '../lib/format';
import { routeHref } from '../routes';
import { kindLabel } from './CostsPage';

export type Tone = 'danger' | 'warn' | 'info';
export interface Attention { id: string; tone: Tone; title: string; detail?: string; href: string }

const RANK: Record<Tone, number> = { danger: 0, warn: 1, info: 2 };

// "Pabrik A" for one name, "Pabrik A, Pabrik B dan 3 lainnya" for many.
export function names(list: string[], max = 2): string {
  if (list.length <= max) return list.join(', ');
  return `${list.slice(0, max).join(', ')} dan ${fmtNumber(list.length - max)} lainnya`;
}

const QUEUES = { ocr: 'OCR', whatsapp: 'WhatsApp', reports: 'laporan' } as const;

// Everything the superadmin should act on today, worst first. Missing sources (still loading or failed) are skipped.
export function attentionItems(src: {
  month: string;
  system?: SystemStatus; quota?: QuotaItem[]; adoption?: Adoption; quality?: AiQuality;
  missingRates?: string[]; invoices?: Invoice[];
}): Attention[] {
  const out: Attention[] = [];
  const add = (a: Attention) => out.push(a);
  const { system, quota, adoption, quality, missingRates, invoices } = src;
  const month = { month: src.month };

  if (system) {
    const failed = system.services.filter((s) => s.status === 'failed');
    if (failed.length) add({ id: 'services', tone: 'danger', title: `${fmtNumber(failed.length)} layanan gagal dihubungi`,
      detail: failed.map((s) => s.service).join(', '), href: routeHref({ name: 'system' }) });
    for (const key of Object.keys(QUEUES) as (keyof typeof QUEUES)[]) {
      const stuck = system.queues[key]?.stuck ?? 0;
      if (stuck > 0) add({ id: `stuck-${key}`, tone: 'danger', title: `${fmtNumber(stuck)} job macet di antrean ${QUEUES[key]}`, href: routeHref({ name: 'system' }) });
    }
    const ocrFailed = system.queues.ocr?.failedRecent.length ?? 0;
    if (ocrFailed > 0) add({ id: 'ocr-failed', tone: 'warn', title: `${fmtNumber(ocrFailed)} job OCR gagal baru-baru ini`, href: routeHref({ name: 'system' }) });
  }

  if (quota) {
    const over = quota.filter((q) => q.level === 'EXCEEDED');
    if (over.length) add({ id: 'quota-over', tone: 'danger', title: `${fmtNumber(over.length)} pabrik melewati kuota nota`,
      detail: names(over.map((q) => q.factoryName)), href: routeHref({ name: 'quota' }, month) });
    const near = quota.filter((q) => q.level === 'WARNING');
    if (near.length) add({ id: 'quota-near', tone: 'warn', title: `${fmtNumber(near.length)} pabrik mendekati batas kuota`,
      detail: names(near.map((q) => q.factoryName)), href: routeHref({ name: 'quota' }, month) });
    const noPlan = quota.filter((q) => q.plan === null);
    if (noPlan.length) add({ id: 'no-plan', tone: 'info', title: `${fmtNumber(noPlan.length)} pabrik belum punya paket`,
      detail: names(noPlan.map((q) => q.factoryName)), href: routeHref({ name: 'quota' }, month) });
  }

  if (adoption) {
    const idle = adoption.factories.filter((f) => f.inactive);
    if (idle.length) add({ id: 'inactive', tone: 'warn', title: `${fmtNumber(idle.length)} pabrik tidak aktif`,
      detail: names(idle.map((f) => f.factoryName)), href: routeHref({ name: 'adoption' }, { from: adoption.from, to: adoption.to }) });
  }

  if (quality?.factoriesOverPhotoAlarm.length) {
    const list = quality.factoriesOverPhotoAlarm;
    add({ id: 'photos', tone: 'warn', title: `${fmtNumber(list.length)} pabrik memotret terlalu banyak per nota`,
      detail: names(list.map((f) => f.factoryName)), href: routeHref({ name: 'ai-quality' }, { from: quality.from, to: quality.to }) });
  }

  if (missingRates?.length) add({ id: 'rates', tone: 'warn', title: 'Tarif biaya belum diisi',
    detail: missingRates.map(kindLabel).join(', '), href: routeHref({ name: 'costs' }, month) });

  if (invoices) {
    const unpaid = invoices.filter((i) => i.status === 'ISSUED');
    if (unpaid.length) {
      const total = unpaid.reduce((s, i) => s + Number(i.amount), 0);
      add({ id: 'unpaid', tone: 'warn', title: `${fmtNumber(unpaid.length)} tagihan terbit belum lunas`,
        detail: fmtRupiah(String(total)), href: routeHref({ name: 'invoices' }) });
    }
    const drafts = invoices.filter((i) => i.status === 'DRAFT' && i.period.slice(0, 7) === src.month);
    if (drafts.length) add({ id: 'drafts', tone: 'info', title: `${fmtNumber(drafts.length)} draf tagihan belum diterbitkan`, href: routeHref({ name: 'invoices' }) });
  }

  return out.sort((a, b) => RANK[a.tone] - RANK[b.tone]);
}

// Relative change; null when there is nothing to compare with.
export function delta(cur: number | null | undefined, prev: number | null | undefined): number | null {
  if (cur == null || prev == null || prev === 0) return null;
  return (cur - prev) / prev;
}

export interface CostShare { kind: string; cost: number; share: number }
// Variable cost per kind across all factories, largest first; kinds without a rate are listed apart.
export function costShares(costs: Costs): { items: CostShare[]; total: number; missing: string[] } {
  const sums = new Map<string, number>();
  const missing = new Set<string>();
  for (const item of costs.items) for (const k of item.byKind) {
    if (k.cost === null) missing.add(k.kind);
    else sums.set(k.kind, (sums.get(k.kind) ?? 0) + Number(k.cost));
  }
  const total = [...sums.values()].reduce((s, v) => s + v, 0);
  const items = [...sums].map(([kind, cost]) => ({ kind, cost, share: total ? cost / total : 0 })).sort((a, b) => b.cost - a.cost);
  return { items, total, missing: [...missing].filter((k) => !sums.has(k)) };
}

export interface RankedFactory { id: string; name: string; tenant: string; approved: number; inactive: boolean }
export function factoryRanking(adoption: Adoption): RankedFactory[] {
  return adoption.factories
    .map((f) => ({ id: f.factoryId, name: f.factoryName, tenant: f.tenantName, approved: f.approved, inactive: f.inactive }))
    .sort((a, b) => b.approved - a.approved || a.name.localeCompare(b.name));
}

export interface FlowStep { label: string; value: number }
export function noteFlow(adoption: Adoption, quality: AiQuality): FlowStep[] {
  const sum = (k: 'photos' | 'drafts') => adoption.factories.reduce((s, f) => s + f[k], 0);
  return [
    { label: 'Foto masuk', value: sum('photos') },
    { label: 'Draf AI', value: sum('drafts') },
    { label: 'Disahkan', value: quality.approved },
    { label: 'Tanpa koreksi', value: quality.approvedWithoutCorrection },
  ];
}

export interface QuotaRow { id: string; name: string; plan: string; used: number; quota: number; ratio: number; level: QuotaItem['level'] }
// Factories with a plan, fullest first.
export function quotaRows(items: QuotaItem[]): QuotaRow[] {
  return items
    .filter((q) => q.plan !== null && q.notes.quota !== null && q.notes.quota > 0)
    .map((q) => ({ id: q.factoryId, name: q.factoryName, plan: q.plan!.name, used: q.notes.used, quota: q.notes.quota!,
      ratio: q.notes.used / q.notes.quota!, level: q.level }))
    .sort((a, b) => b.ratio - a.ratio);
}
