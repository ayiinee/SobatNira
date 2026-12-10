import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchPlatformMe, PlatformAccessError } from './platform';
import { apiErrorMessage, platformGet } from './client';

afterEach(() => vi.unstubAllGlobals());

describe('fetchPlatformMe', () => {
  it('mengirim bearer token dan mengembalikan body', async () => {
    const body = { userId: 'u1', role: 'superadmin', modules: ['a'] };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchPlatformMe('tok', 'http://api.test')).resolves.toEqual(body);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://api.test/platform/me');
    expect(init.headers.Authorization).toBe('Bearer tok');
  });

  it('melempar PlatformAccessError pada 403', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 403 })));
    const err = await fetchPlatformMe('tok', 'http://api.test').catch((e) => e);
    expect(err).toBeInstanceOf(PlatformAccessError);
    expect(err.status).toBe(403);
  });
});

describe('apiErrorMessage 400', () => {
  const run = async (body: string) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status: 400 })));
    return apiErrorMessage(await platformGet('/platform/x', 'tok', {}, 'http://api.test').catch((e) => e));
  };

  it('menampilkan message dari API', async () => {
    expect(await run('{"message":"Rentang tanggal tidak valid."}')).toBe('Rentang tanggal tidak valid.');
  });

  it('memakai teks umum bila message bukan string', async () => {
    expect(await run('{"message":["a"]}')).toBe('Permintaan tidak valid.');
    expect(await run('bukan json')).toBe('Permintaan tidak valid.');
  });
});
