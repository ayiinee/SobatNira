import type { GoTrueMFAApi } from '@supabase/supabase-js';

type MfaApi = Pick<GoTrueMFAApi, 'listFactors' | 'unenroll' | 'enroll'>;
export type Enrollment = { id: string; qr: string; secret: string };

// GoTrue caps factors per user, so drop abandoned unverified TOTP factors before enrolling a new one.
export async function startTotpEnrollment(mfa: MfaApi): Promise<Enrollment> {
  const { data: factors, error: listError } = await mfa.listFactors();
  if (listError || !factors) throw listError ?? new Error('listFactors returned no data');
  for (const factor of factors.all) {
    if (factor.factor_type !== 'totp' || factor.status !== 'unverified') continue;
    const { error } = await mfa.unenroll({ factorId: factor.id });
    if (error) throw error;
  }
  const { data, error } = await mfa.enroll({ factorType: 'totp' });
  if (error || !data) throw error ?? new Error('enroll returned no data');
  return { id: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
}
