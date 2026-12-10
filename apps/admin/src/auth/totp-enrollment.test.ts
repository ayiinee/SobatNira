import { describe, expect, it } from 'vitest';
import { startTotpEnrollment } from './totp-enrollment';

describe('startTotpEnrollment', () => {
  it('hapus faktor TOTP belum terverifikasi sebelum mendaftar ulang', async () => {
    const calls: string[] = [];
    const mfa = {
      listFactors: async () => ({
        data: {
          all: [
            { id: 'old', factor_type: 'totp', status: 'unverified' },
            { id: 'ok', factor_type: 'totp', status: 'verified' },
            { id: 'phone', factor_type: 'phone', status: 'unverified' },
          ],
        },
        error: null,
      }),
      unenroll: async ({ factorId }: { factorId: string }) => {
        calls.push(`unenroll:${factorId}`);
        return { data: { id: factorId }, error: null };
      },
      enroll: async () => {
        calls.push('enroll');
        return { data: { id: 'new', type: 'totp', totp: { qr_code: 'qr', secret: 's', uri: 'u' } }, error: null };
      },
    };
    const enrollment = await startTotpEnrollment(mfa as never);
    expect(calls).toEqual(['unenroll:old', 'enroll']);
    expect(enrollment).toEqual({ id: 'new', qr: 'qr', secret: 's' });
  });
});
