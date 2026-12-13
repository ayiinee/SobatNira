import { useState } from 'react';
import { Button } from '../ui';
import { AuthLayout } from './AuthLayout';
import { OtpInput } from './OtpInput';
import { supabase } from './supabase';

export function MfaVerifyPage({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function verify(value: string) {
    setBusy(true);
    setError(null);
    const { data: factors, error: listError } = await supabase.auth.mfa.listFactors();
    const factor = factors?.totp[0];
    if (listError || !factor) {
      setError('Faktor MFA tidak ditemukan.');
      setBusy(false);
      return;
    }
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code: value });
    if (error) {
      setError('Kode tidak valid. Coba lagi.');
      setBusy(false);
    } else onDone();
  }

  return (
    <AuthLayout step="verify-mfa" hasEnroll={false}>
      <div className="auth-form">
        <h1>Verifikasi MFA</h1>
        <p className="auth-lead">Masukkan kode 6 digit dari aplikasi autentikator Anda.</p>
        <OtpInput value={code} onChange={(v) => { setCode(v); if (v) setError(null); }} onComplete={verify} invalid={!!error} disabled={busy} />
        {error && <p className="auth-error auth-otp-error" role="alert">{error}</p>}
        <div className="auth-actions">
          <Button variant="ghost" onClick={() => void supabase.auth.signOut()}>Keluar</Button>
        </div>
      </div>
    </AuthLayout>
  );
}
