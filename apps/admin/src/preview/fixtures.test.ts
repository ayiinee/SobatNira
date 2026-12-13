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
});
