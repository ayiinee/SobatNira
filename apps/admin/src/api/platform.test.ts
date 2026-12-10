import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchPlatformMe, PlatformAccessError } from './platform';
import { apiErrorMessage, platformGet, platformSend } from './client';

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

describe('platformSend', () => {
  it('mengirim PUT JSON dengan bearer token', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(platformSend('PUT', '/platform/cost-rates', 'tok', { kind: 'PHOTO' }, { baseUrl: 'http://api.test' })).resolves.toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://api.test/platform/cost-rates');
    expect(init.method).toBe('PUT');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(init.headers.Authorization).toBe('Bearer tok');
    expect(init.body).toBe('{"kind":"PHOTO"}');
  });

  it('menampilkan pesan 409 dari API', async () => {
    const msg = 'Tarif untuk jenis dan tanggal itu sudah ada.';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ message: msg }), { status: 409 })));
    const err = await platformSend('PUT', '/platform/cost-rates', 'tok', {}, { baseUrl: 'http://api.test' }).catch((e) => e);
    expect(apiErrorMessage(err)).toBe(msg);
  });

  it('platformSend POST sends Idempotency-Key header when given', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await platformSend('POST', '/platform/tenants', 'tok', { name: 'A' }, { idempotencyKey: 'k-1', baseUrl: 'http://api.test' });
    const [, init] = fetchMock.mock.calls[0];
    expect(init.method).toBe('POST');
    expect(init.headers['Idempotency-Key']).toBe('k-1');
  });

  it('platformSend surfaces 404 message', async () => {
    const msg = 'Tenant tidak ditemukan.';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ message: msg }), { status: 404 })));
    const err = await platformSend('POST', '/platform/tenants/x/suspend', 'tok', {}, { baseUrl: 'http://api.test' }).catch((e) => e);
    expect(apiErrorMessage(err)).toBe(msg);
  });

  it('platformSend surfaces 503 message', async () => {
    const msg = 'Pendaftaran akun baru belum diaktifkan. Gunakan akun Auth yang sudah ada.';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ message: msg }), { status: 503 })));
    const err = await platformSend('POST', '/platform/invitations', 'tok', {}, { baseUrl: 'http://api.test' }).catch((e) => e);
    expect(apiErrorMessage(err)).toBe(msg);
  });
});
