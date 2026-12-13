import { describe, expect, it } from 'vitest';
import { previewResponse } from './fixtures';

type Me = { modules: string[] };
type Tenants = { items: { id: string; name: string; factories: { id: string }[] }[] };

const get = <T = unknown>(p: string) => previewResponse('GET', p) as T;

describe('preview fixtures', () => {
  it('answers every endpoint the pages call', () => {
    const tenants = get<Tenants>('/platform/tenants');
    const tenantId = tenants.items[0].id;
    const factoryId = tenants.items[0].factories[0].id;
    const paths = [
      '/platform/me', '/platform/overview?month=2026-12', '/platform/metrics/revenue', '/platform/metrics/adoption',
      '/platform/metrics/ai-quality', '/platform/usage', '/platform/costs', '/platform/cost-rates', '/platform/tenants',
      `/platform/tenants/${tenantId}`, `/platform/factories/${factoryId}/users`, `/platform/factories/${factoryId}/support`,
      `/platform/factories/${factoryId}/support/notes`, `/platform/support/${factoryId}/notes`, '/platform/plans',
      '/platform/quota?month=2026-12', '/platform/invoices', '/platform/settings', '/platform/system/status', '/platform/audit',
    ];
    for (const p of paths) expect(get(p), p).not.toBeUndefined();
  });

  it('me grants every module', () => {
    expect(get<Me>('/platform/me').modules).toEqual(expect.arrayContaining([
      'overview', 'tenants', 'users', 'adoption', 'ai-quality', 'usage', 'costs', 'plans', 'system', 'audit', 'support-access',
    ]));
  });

  it('POST /platform/tenants adds a tenant that GET then lists', () => {
    const before = get<Tenants>('/platform/tenants').items.length;
    previewResponse('POST', '/platform/tenants', { name: 'PG Uji Baru', reason: 'x' });
    const after = get<Tenants>('/platform/tenants').items;
    expect(after).toHaveLength(before + 1);
    expect(after.some((t) => t.name === 'PG Uji Baru')).toBe(true);
  });

  it('unknown path is a 404', () => {
    expect(() => previewResponse('GET', '/platform/nope')).toThrowError(expect.objectContaining({ status: 404 }));
  });

  it('suspend and activate toggle tenant, factory and member', () => {
    const t = () => get<Tenants & { items: { isActive: boolean; factories: { id: string; isActive: boolean }[] }[] }>('/platform/tenants').items[0];
    const { id, factories } = t();
    previewResponse('POST', `/platform/tenants/${id}/suspend`, { reason: 'x' });
    expect(t().isActive).toBe(false);
    previewResponse('POST', `/platform/tenants/${id}/activate`, { reason: 'x' });
    expect(t().isActive).toBe(true);
    previewResponse('POST', `/platform/factories/${factories[0].id}/suspend`, {});
    expect(t().factories[0].isActive).toBe(false);
    const users = () => get<{ items: { id: string; isActive: boolean }[] }>(`/platform/factories/${factories[0].id}/users`).items;
    previewResponse('POST', `/platform/factories/${factories[0].id}/members/${users()[0].id}/deactivate`, {});
    expect(users()[0].isActive).toBe(false);
    previewResponse('POST', '/platform/invitations', { factoryId: factories[0].id, email: 'baru@example.com', role: 'admin' });
    expect(users().some((u) => (u as { display?: string }).display === 'baru@example.com')).toBe(true);
  });

  it('plans and settings writes show up in GET', () => {
    type P = { items: { id: string; name: string; isActive: boolean }[] };
    const n = get<P>('/platform/plans').items.length;
    previewResponse('POST', '/platform/plans', { code: 'X', name: 'Paket X', noteQuota: '10', aiReportQuota: '1', monthlyPrice: '1', overageNotePrice: '1' });
    const plans = get<P>('/platform/plans').items;
    expect(plans).toHaveLength(n + 1);
    const x = plans[n];
    previewResponse('PUT', `/platform/plans/${x.id}`, { code: 'X', name: 'Paket Y', noteQuota: '10', aiReportQuota: '1', monthlyPrice: '1', overageNotePrice: '1', isActive: false });
    expect(get<P>('/platform/plans').items[n]).toMatchObject({ name: 'Paket Y', isActive: false });
    previewResponse('PUT', '/platform/settings/stuck_job_minutes', { value: 77, reason: '' });
    expect(get<{ items: { key: string; value: number }[] }>('/platform/settings').items.find((s) => s.key === 'stuck_job_minutes')?.value).toBe(77);
  });

  it('cost rate, invoice and support request writes show up in GET', () => {
    type R = { items: { kind: string; unitCost: string; current: boolean }[] };
    previewResponse('PUT', '/platform/cost-rates', { kind: 'WHATSAPP_MESSAGE', unitCost: '99', effectiveFrom: '2026-12-01', reason: '' });
    expect(get<R>('/platform/cost-rates').items.some((r) => r.kind === 'WHATSAPP_MESSAGE' && r.unitCost === '99' && r.current)).toBe(true);

    type I = { items: { id: string; number: string; status: string }[] };
    const created = previewResponse('POST', '/platform/invoices', { factoryId: 'f1', period: '2026-12', amount: '5', reason: '' }) as { invoiceId: string };
    previewResponse('PUT', `/platform/invoices/${created.invoiceId}`, { status: 'ISSUED', reason: '' });
    expect(get<I>('/platform/invoices').items.find((i) => i.id === created.invoiceId)?.status).toBe('ISSUED');

    const reqs = () => get<{ requests: unknown[] }>('/platform/factories/f1/support').requests.length;
    const before = reqs();
    previewResponse('POST', '/platform/factories/f1/support-requests', { reason: 'cek' });
    expect(reqs()).toBe(before + 1);
  });

  it('subscription updates the factory quota plan; unknown write is a 404', () => {
    const plan = get<{ items: { id: string }[] }>('/platform/plans').items[1];
    previewResponse('POST', '/platform/factories/f9/subscriptions', { planId: plan.id, status: 'TRIAL', startsOn: '2026-12-01' });
    const q = get<{ items: { factoryId: string; plan: { id: string } | null; status: string }[] }>('/platform/quota').items.find((i) => i.factoryId === 'f9');
    expect(q).toMatchObject({ plan: { id: plan.id }, status: 'TRIAL' });
    expect(() => previewResponse('POST', '/platform/nope', {})).toThrowError(expect.objectContaining({ status: 404 }));
  });
});
