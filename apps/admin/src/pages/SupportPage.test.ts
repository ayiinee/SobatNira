import { describe, expect, it } from 'vitest';
import { PlatformAccessError } from '../api/platform';
import { isSupportClosed, SUPPORT_CLOSED } from './SupportPage';

describe('support access', () => {
  it('treats only 403 as a closed grant', () => {
    expect(isSupportClosed(new PlatformAccessError(403))).toBe(true);
    expect(isSupportClosed(new PlatformAccessError(404))).toBe(false);
    expect(isSupportClosed(new Error('x'))).toBe(false);
    expect(SUPPORT_CLOSED).toBe('Izin akses support tidak aktif.');
  });
});
