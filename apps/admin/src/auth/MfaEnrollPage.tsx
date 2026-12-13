import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button, Skeleton } from '../ui';
import { AuthLayout } from './AuthLayout';
import { OtpInput } from './OtpInput';
import { supabase } from './supabase';
import { startTotpEnrollment, type Enrollment } from './totp-enrollment';

export function MfaEnrollPage({ onDone }: { onDone: () => void }) {
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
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

  async function verify(value: string) {
    if (!enrollment) return;
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: enrollment.id, code: value });
    if (error) {
      setError('Kode tidak valid. Coba lagi.');
      setBusy(false);
    } else onDone();
  }

  const copyTimer = useRef<number>(undefined);
  useEffect(() => () => clearTimeout(copyTimer.current), []);

  async function copy() {
    if (!enrollment) return;
    try {
      await navigator.clipboard.writeText(enrollment.secret);
    } catch {
      return; // clipboard blocked: the key stays visible for manual copy
    }
    setCopied(true);
    clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied(false), 1500);
  }

  return (
    <AuthLayout step="enroll-mfa" hasEnroll>
      <div className="auth-form">
        <h1>Daftarkan MFA</h1>
        <p className="auth-lead">Pindai kode QR dengan aplikasi autentikator, lalu masukkan kode 6 digit.</p>
        <div className="auth-qr">
          {enrollment ? <img src={enrollment.qr} alt="Kode QR TOTP" width={180} height={180} /> : <Skeleton width={180} height={180} />}
        </div>
        {enrollment && (
          <div className="auth-secret">
            <span>Kunci manual</span>
            <code>{enrollment.secret}</code>
            <Button size="sm" variant="secondary" icon={copied ? Check : Copy} onClick={() => void copy()}>{copied ? 'Disalin' : 'Salin'}</Button>
          </div>
        )}
        <OtpInput value={code} onChange={(v) => { setCode(v); if (v) setError(null); }} onComplete={verify} invalid={!!error && !!enrollment} disabled={!enrollment || busy} />
        {error && <p className="auth-error auth-otp-error" role="alert">{error}</p>}
        <div className="auth-actions">
          <Button variant="ghost" onClick={() => void supabase.auth.signOut()}>Keluar</Button>
        </div>
      </div>
    </AuthLayout>
  );
}
