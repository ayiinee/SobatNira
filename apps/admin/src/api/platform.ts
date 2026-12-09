export type PlatformMe = { userId: string; role: 'superadmin'; modules: string[] };

export class PlatformAccessError extends Error {
  constructor(readonly status: number) {
    super(`Permintaan /platform/me gagal (${status})`);
    this.name = 'PlatformAccessError';
  }
}

export async function fetchPlatformMe(
  accessToken: string,
  baseUrl: string = import.meta.env.VITE_API_BASE_URL,
): Promise<PlatformMe> {
  const res = await fetch(`${baseUrl}/platform/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new PlatformAccessError(res.status);
  return res.json();
}
