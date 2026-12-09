import { useState, type FormEvent } from 'react';
import { supabase } from './supabase';

export function MfaVerifyPage({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const { data: factors, error: listError } = await supabase.auth.mfa.listFactors();
    const factor = factors?.totp[0];
    if (listError || !factor) {
      setError('Faktor MFA tidak ditemukan.');
      return;
    }
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
    if (error) setError('Kode tidak valid. Coba lagi.');
    else onDone();
  }

  return (
    <form onSubmit={submit}>
      <h1>Verifikasi MFA</h1>
      <label>
        Kode 6 digit
        <input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" maxLength={6} required autoComplete="one-time-code" />
      </label>
      {error && <p role="alert">{error}</p>}
      <button>Verifikasi</button>
      <button type="button" onClick={() => void supabase.auth.signOut()}>Keluar</button>
    </form>
  );
}
