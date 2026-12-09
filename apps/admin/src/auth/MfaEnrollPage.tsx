import { useEffect, useState, type FormEvent } from 'react';
import { supabase } from './supabase';

type Enrollment = { id: string; qr: string; secret: string };

export function MfaEnrollPage({ onDone }: { onDone: () => void }) {
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    supabase.auth.mfa.enroll({ factorType: 'totp' }).then(({ data, error }) => {
      if (!active) return;
      if (error || !data) setError('Gagal memulai pendaftaran MFA.');
      else setEnrollment({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
    });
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
    </form>
  );
}
