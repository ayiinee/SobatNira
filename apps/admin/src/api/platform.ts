import { platformGet } from './client';

export type PlatformMe = { userId: string; role: 'superadmin'; modules: string[] };

export class PlatformAccessError extends Error {
  constructor(readonly status: number, readonly detail?: string) {
    super(`Permintaan platform gagal (${status})`);
    this.name = 'PlatformAccessError';
  }
}

export function fetchPlatformMe(accessToken: string, baseUrl?: string): Promise<PlatformMe> {
  return platformGet<PlatformMe>('/platform/me', accessToken, {}, baseUrl);
}
