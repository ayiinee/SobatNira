import { PlatformAccessError } from './platform';

export async function platformGet<T>(
  path: string,
  token: string,
  query: Record<string, string | undefined> = {},
  baseUrl: string = import.meta.env.VITE_API_BASE_URL,
): Promise<T> {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v) params.set(k, v);
  const qs = params.toString();
  const res = await fetch(`${baseUrl}${path}${qs ? `?${qs}` : ''}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    // Only a 400 carries a message meant for the user (e.g. an invalid date range).
    const body = res.status === 400 ? await res.json().catch(() => null) : null;
    throw new PlatformAccessError(res.status, typeof body?.message === 'string' ? body.message : undefined);
  }
  return res.json();
}

export async function platformSend<T>(
  method: 'PUT' | 'POST',
  path: string,
  token: string,
  body: unknown,
  opts: { idempotencyKey?: string; baseUrl?: string } = {},
): Promise<T> {
  const { idempotencyKey, baseUrl = import.meta.env.VITE_API_BASE_URL } = opts;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    // 400, 404, 409 and 503 carry a message meant for the user (e.g. a duplicate rate).
    const data = res.status === 400 || res.status === 404 || res.status === 409 || res.status === 503 ? await res.json().catch(() => null) : null;
    throw new PlatformAccessError(res.status, typeof data?.message === 'string' ? data.message : undefined);
  }
  return res.json();
}

// User-facing text for a failed platform request (401/429 per Phase 0 notes).
export function apiErrorMessage(err: unknown): string {
  const status = err instanceof PlatformAccessError ? err.status : 0;
  if (status === 400) return (err as PlatformAccessError).detail ?? 'Permintaan tidak valid.';
  if (status === 409) return (err as PlatformAccessError).detail ?? 'Data sudah ada.';
  if (status === 404) return (err as PlatformAccessError).detail ?? 'Data tidak ditemukan.';
  if (status === 503) return (err as PlatformAccessError).detail ?? 'Layanan belum tersedia. Coba lagi nanti.';
  if (status === 401) return 'Sesi berakhir. Silakan masuk lagi.';
  if (status === 403) return 'Akun ini tidak memiliki akses superadmin.';
  if (status === 429) return 'Terlalu banyak permintaan. Coba lagi sebentar.';
  return 'Gagal memuat data. Coba lagi nanti.';
}
