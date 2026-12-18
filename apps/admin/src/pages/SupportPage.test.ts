import { describe, expect, it } from 'vitest';
import { PlatformAccessError } from '../api/platform';
import type { SupportRequest } from '../api/types';
import { isSupportClosed, SUPPORT_CLOSED, supportSteps } from './SupportPage';

describe('support access', () => {
  it('treats only 403 as a closed grant', () => {
    expect(isSupportClosed(new PlatformAccessError(403))).toBe(true);
    expect(isSupportClosed(new PlatformAccessError(404))).toBe(false);
    expect(isSupportClosed(new Error('x'))).toBe(false);
    expect(SUPPORT_CLOSED).toBe('Izin akses support tidak aktif.');
  });
});

const req = (status: SupportRequest['status'], createdAt: string): SupportRequest =>
  ({ id: createdAt, requestedBy: null, reason: 'x', status, createdAt, expiresAt: createdAt, decidedAt: null });
const states = (s: Parameters<typeof supportSteps>[0]) => supportSteps(s).map((x) => `${x.label}:${x.state}`);
const grant = { id: 'g', grantedBy: null, grantedAt: '2026-12-12', expiresAt: '2026-12-19', duration: '7d' as const };

describe('support steps', () => {
  it('follows the newest request and the active grant', () => {
    expect(states({ active: null, requests: [] })).toEqual(['Diminta:current', 'Disetujui pemilik:', 'Dibuka:', 'Berakhir:']);
    expect(states({ active: null, requests: [req('APPROVED', '2026-12-01'), req('PENDING', '2026-12-10')] }))
      .toEqual(['Diminta:done', 'Disetujui pemilik:current', 'Dibuka:', 'Berakhir:']);
    expect(states({ active: grant, requests: [req('APPROVED', '2026-12-11')] }))
      .toEqual(['Diminta:done', 'Disetujui pemilik:done', 'Dibuka:done', 'Berakhir:current']);
    expect(states({ active: null, requests: [req('APPROVED', '2026-12-11')] }))
      .toEqual(['Diminta:done', 'Disetujui pemilik:done', 'Dibuka:done', 'Berakhir:done']);
    expect(states({ active: null, requests: [req('REJECTED', '2026-12-11')] }))
      .toEqual(['Diminta:done', 'Ditolak:bad', 'Dibuka:', 'Berakhir:']);
  });
});
