import { useEffect, useRef, useState, type FormEvent } from 'react';
import { supabase } from './supabase';
import { startTotpEnrollment, type Enrollment } from './totp-enrollment';

export function MfaEnrollPage({ onDone }: { onDone: () => void }) {
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  // StrictMode runs the effect twice; share one enrollment so the second run cannot orphan a factor.
  const started = useRef<Promise<Enrollment> | null>(null);

  useEffect(() => {
    let active = true;
    started.current ??= startTotpEnrollment(supabase.auth.mfa);
    started.current.then(
      (result) => active && setEnrollment(result),
      () => active && setError('Gagal memulai pendaftaran MFA.'),
    );
    return () => {
      active = false;
    };
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!enrollment) return;
    setError(null);
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: enrollment.id, code });
    if (error) setError('Kode tidak valid. Coba lagi.');
    else onDone();
  }

  return (
    <form onSubmit={submit}>
      <h1>Daftarkan MFA</h1>
      <p>Pindai kode QR dengan aplikasi autentikator, lalu masukkan kode 6 digit.</p>
      {enrollment && <img src={enrollment.qr} alt="Kode QR TOTP" width={200} height={200} />}
      {enrollment && <p>Kunci manual: <code>{enrollment.secret}</code></p>}
      <label>
        Kode 6 digit
        <input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" maxLength={6} required autoComplete="one-time-code" />
      </label>
      {error && <p role="alert">{error}</p>}
      <button disabled={!enrollment}>Verifikasi</button>
      <button type="button" onClick={() => void supabase.auth.signOut()}>Keluar</button>
    </form>
  );
}
