import { describe, expect, it, vi } from 'vitest';
import { platformGet } from './api/client';
import { NAV_AREAS, parseRoute, routeHref, routeQuery } from './routes';
import { initialRange } from './components/RangePicker';
import { initialMonth } from './lib/month';

describe('routes', () => {
  it('parseRoute maps hashes and falls back to overview', () => {
    expect(parseRoute('#/tenants/1b0e…')).toEqual({ name: 'tenant', id: '1b0e…' });
    expect(parseRoute('#/ai-quality')).toEqual({ name: 'ai-quality' });
    expect(parseRoute('#/unknown')).toEqual({ name: 'overview' });
    expect(parseRoute('#/usage')).toEqual({ name: 'usage' });
    expect(parseRoute('#/costs')).toEqual({ name: 'costs' });
    expect(routeHref({ name: 'tenant', id: 'x' })).toBe('#/tenants/x');
    expect(parseRoute('#/support/f1')).toEqual({ name: 'support', id: 'f1' });
    expect(parseRoute('#/support')).toEqual({ name: 'overview' });
    expect(routeHref({ name: 'support', id: 'f1' })).toBe('#/support/f1');
  });
  it('parseRoute accepts plans, quota, invoices, settings', () => {
    for (const name of ['plans', 'quota', 'invoices', 'settings']) expect(parseRoute(`#/${name}`)).toEqual({ name });
  });
});

describe('route query', () => {
  it('defaults to overview and ignores the query when parsing', () => {
    expect(parseRoute('')).toEqual({ name: 'overview' });
    expect(parseRoute('#/revenue')).toEqual({ name: 'revenue' });
    expect(parseRoute('#/costs?month=2025-02')).toEqual({ name: 'costs' });
  });
  it('routeQuery and routeHref carry the period', () => {
    expect(routeQuery('#/ai-quality?from=2025-02-01&to=2025-02-28')).toEqual({ from: '2025-02-01', to: '2025-02-28' });
    expect(routeQuery('#/costs')).toEqual({});
    expect(routeHref({ name: 'costs' }, { month: '2025-02' })).toBe('#/costs?month=2025-02');
    expect(routeHref({ name: 'costs' })).toBe('#/costs');
    expect(routeHref({ name: 'costs' }, {})).toBe('#/costs');
  });
  it('initialRange and initialMonth use valid query, else default', () => {
    expect(initialRange({ from: '2025-02-01', to: '2025-02-28' })).toEqual({ from: '2025-02-01', to: '2025-02-28' });
    expect(initialRange({ from: 'bad', to: '2025-02-28' })).toEqual(initialRange({}));
    expect(initialRange({ from: '2025-02-01' })).toEqual(initialRange({}));
    expect(initialMonth({ month: '2025-02' })).toBe('2025-02');
    expect(initialMonth({ month: 'bad' })).toMatch(/^\d{4}-\d{2}$/);
    expect(initialMonth({ month: 'bad' })).toBe(initialMonth({}));
  });
});

describe('NAV_AREAS', () => {
  const visible = (modules: string[]) =>
    NAV_AREAS.flatMap((a) => a.items).filter((i) => modules.includes(i.module)).map((i) => i.label);
  it('overview module shows Overview and Pendapatan', () => {
    expect(visible(['overview'])).toEqual(['Overview', 'Pendapatan']);
  });
  it('shows usage and costs only when the module is granted', () => {
    expect(visible(['usage'])).toEqual(['Pemakaian']);
    expect(visible(['costs'])).toEqual(['Biaya']);
    expect(visible(['audit'])).not.toContain('Pemakaian');
  });
  it('NAV lists Paket, Kuota, Tagihan under Bisnis and Pengaturan under Operasional', () => {
    const area = (label: string, modules: string[]) =>
      NAV_AREAS.find((a) => a.label === label)!.items.filter((i) => modules.includes(i.module)).map((i) => i.label);
    expect(area('Bisnis', ['costs', 'plans'])).toEqual(['Biaya', 'Paket', 'Kuota', 'Tagihan']);
    expect(area('Operasional', ['system'])).toEqual(['Status sistem', 'Pengaturan']);
  });
});

describe('platformGet', () => {
  it('drops empty query values and throws status errors', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 429 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(platformGet('/platform/tenants', 't', { cursor: undefined, limit: '50' }, 'http://api'))
      .rejects.toMatchObject({ status: 429 });
    expect(fetchMock.mock.calls[0][0]).toBe('http://api/platform/tenants?limit=50');
    vi.unstubAllGlobals();
  });
});
