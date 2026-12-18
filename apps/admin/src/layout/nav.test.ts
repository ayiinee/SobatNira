import { describe, expect, it } from 'vitest';
import { breadcrumb, visibleNav } from './nav';

describe('visibleNav', () => {
  it('overview module shows Ringkasan and Bisnis > Pendapatan only', () => {
    const nav = visibleNav(['overview']);
    expect(nav.map((g) => g.label)).toEqual(['Ringkasan', 'Bisnis']);
    expect(nav[1].items.map((i) => i.label)).toEqual(['Pendapatan']);
  });
  it('returns nothing without modules', () => {
    expect(visibleNav([])).toEqual([]);
  });
});

describe('breadcrumb', () => {
  it('tenant has two items with the tenant name', () => {
    const b = breadcrumb({ name: 'tenant', id: 't1' }, { tenant: 'PG Makmur' });
    expect(b).toEqual([{ label: 'Tenant & pabrik', href: '#/tenants' }, { label: 'PG Makmur' }]);
  });
  it('support has three items', () => {
    const b = breadcrumb({ name: 'support', id: 'f1' }, { factory: 'Pabrik A' });
    expect(b.map((x) => x.label)).toEqual(['Tenant & pabrik', 'Pabrik A', 'Akses support']);
    expect(b[0].href).toBe('#/tenants');
  });
  it('other routes are a single item', () => {
    expect(breadcrumb({ name: 'costs' }, {})).toEqual([{ label: 'Biaya' }]);
  });
});
