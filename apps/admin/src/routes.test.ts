import { describe, expect, it, vi } from 'vitest';
import { platformGet } from './api/client';
import { parseRoute, routeHref } from './routes';

describe('routes', () => {
  it('parseRoute maps hashes and falls back to tenants', () => {
    expect(parseRoute('#/tenants/1b0e…')).toEqual({ name: 'tenant', id: '1b0e…' });
    expect(parseRoute('#/ai-quality')).toEqual({ name: 'ai-quality' });
    expect(parseRoute('#/unknown')).toEqual({ name: 'tenants' });
    expect(routeHref({ name: 'tenant', id: 'x' })).toBe('#/tenants/x');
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
