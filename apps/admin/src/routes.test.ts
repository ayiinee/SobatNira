import { describe, expect, it, vi } from 'vitest';
import { platformGet } from './api/client';
import { NAV_AREAS, parseRoute, routeHref } from './routes';

describe('routes', () => {
  it('parseRoute maps hashes and falls back to tenants', () => {
    expect(parseRoute('#/tenants/1b0e…')).toEqual({ name: 'tenant', id: '1b0e…' });
    expect(parseRoute('#/ai-quality')).toEqual({ name: 'ai-quality' });
    expect(parseRoute('#/unknown')).toEqual({ name: 'tenants' });
    expect(parseRoute('#/usage')).toEqual({ name: 'usage' });
    expect(parseRoute('#/costs')).toEqual({ name: 'costs' });
    expect(routeHref({ name: 'tenant', id: 'x' })).toBe('#/tenants/x');
  });
});

describe('NAV_AREAS', () => {
  const visible = (modules: string[]) =>
    NAV_AREAS.flatMap((a) => a.items).filter((i) => modules.includes(i.module)).map((i) => i.label);
  it('shows usage and costs only when the module is granted', () => {
    expect(visible(['usage'])).toEqual(['Pemakaian']);
    expect(visible(['costs'])).toEqual(['Biaya']);
    expect(visible(['audit'])).not.toContain('Pemakaian');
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
