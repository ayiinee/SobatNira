import { describe, expect, it } from 'vitest';
import type { Adoption, AiQuality, Costs, Invoice, QuotaItem, SystemStatus } from '../api/types';
import { attentionItems, costShares, delta, factoryRanking, names, noteFlow, quotaRows } from './overview-data';

const q = (name: string, level: QuotaItem['level'], used: number, quota: number | null): QuotaItem => ({
  tenantId: 't', tenantName: 'T', factoryId: name, factoryName: name, plan: quota === null ? null : { id: 'p', code: 'P', name: 'Pro' },
  status: null, notes: { used, quota }, aiReports: { used: 0, quota: null }, overageNotes: 0, level,
});

describe('attentionItems', () => {
  it('lists problems worst first and skips missing sources', () => {
    const system = { checkedAt: '', services: [{ service: 'fastapi', status: 'failed', durationMs: 1, message: '' }],
      queues: { ocr: { queued: 0, processing: 0, stuck: 2, failedRecent: [] }, whatsapp: { queued: 0, stuck: 0, lastSentAt: null },
        reports: { queued: 0, stuck: 0, failedRecent: [] } } } as SystemStatus;
    const invoices = [
      { status: 'ISSUED', amount: '1000', period: '2026-11' }, { status: 'ISSUED', amount: '500', period: '2026-10' },
      { status: 'DRAFT', amount: '1', period: '2026-12' }, { status: 'DRAFT', amount: '1', period: '2026-11' },
    ] as Invoice[];
    const items = attentionItems({ month: '2026-12', system, quota: [q('A', 'EXCEEDED', 9, 5), q('B', null, 1, null)],
      missingRates: ['WHATSAPP_MESSAGE'], invoices });
    expect(items.map((i) => [i.id, i.tone])).toEqual([
      ['services', 'danger'], ['stuck-ocr', 'danger'], ['quota-over', 'danger'],
      ['rates', 'warn'], ['unpaid', 'warn'], ['no-plan', 'info'], ['drafts', 'info'],
    ]);
    expect(items.find((i) => i.id === 'unpaid')!.title).toBe('2 tagihan terbit belum lunas');
    expect(items.find((i) => i.id === 'drafts')!.title).toBe('1 draf tagihan belum diterbitkan');
    expect(items.find((i) => i.id === 'quota-over')!.href).toBe('#/quota?month=2026-12');
  });
  it('is empty when nothing is wrong', () => {
    expect(attentionItems({ month: '2026-12', quota: [q('A', null, 1, 5)], missingRates: [], invoices: [] })).toEqual([]);
  });
});

describe('helpers', () => {
  it('shortens long name lists', () => {
    expect(names(['A'])).toBe('A');
    expect(names(['A', 'B', 'C', 'D'])).toBe('A, B dan 2 lainnya');
  });
  it('computes relative change', () => {
    expect(delta(110, 100)).toBeCloseTo(0.1);
    expect(delta(5, 0)).toBeNull();
    expect(delta(null, 3)).toBeNull();
  });
  it('sums cost per kind and keeps unpriced kinds apart', () => {
    const costs = { items: [
      { byKind: [{ kind: 'PHOTO', quantity: 1, cost: '30' }, { kind: 'WA', quantity: 1, cost: null }] },
      { byKind: [{ kind: 'PHOTO', quantity: 1, cost: '10' }, { kind: 'OCR', quantity: 1, cost: '60' }] },
    ] } as Costs;
    const r = costShares(costs);
    expect(r.total).toBe(100);
    expect(r.items).toEqual([{ kind: 'OCR', cost: 60, share: 0.6 }, { kind: 'PHOTO', cost: 40, share: 0.4 }]);
    expect(r.missing).toEqual(['WA']);
  });
  it('ranks factories and quota rows', () => {
    const adoption = { factories: [
      { factoryId: 'a', factoryName: 'A', tenantName: 'T', approved: 5, inactive: false, photos: 10, drafts: 8 },
      { factoryId: 'b', factoryName: 'B', tenantName: 'T', approved: 9, inactive: true, photos: 20, drafts: 15 },
    ] } as Adoption;
    expect(factoryRanking(adoption).map((f) => f.id)).toEqual(['b', 'a']);
    expect(noteFlow(adoption, { approved: 14, approvedWithoutCorrection: 10 } as AiQuality).map((s) => s.value)).toEqual([30, 23, 14, 10]);
    expect(quotaRows([q('A', null, 1, 10), q('B', 'EXCEEDED', 12, 10), q('C', null, 0, null)]).map((r) => r.id)).toEqual(['B', 'A']);
  });
});
