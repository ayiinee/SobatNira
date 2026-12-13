import { Eye, EyeOff } from 'lucide-react';
import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { Button, TextField, email as emailRule, required, validate } from '../ui';
import { AuthLayout } from './AuthLayout';
import { supabase } from './supabase';

// onDone is only for preview, where there is no auth-state listener to advance the screen.
export function LoginPage({ onDone }: { onDone?: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [caps, setCaps] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setShowErrors(true);
    if (validate(email, [required(), emailRule]) || validate(password, [required()])) return;
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) setError('Email atau kata sandi salah.');
    else onDone?.();
    setBusy(false);
  }

  const watchCaps = (e: KeyboardEvent) => setCaps(e.getModifierState('CapsLock'));

  return (
    <AuthLayout step="login" hasEnroll={false}>
      <form className={`auth-form ${error ? 'is-bad' : ''}`} onSubmit={submit} noValidate>
        <h1>Masuk Superadmin</h1>
        <p className="auth-lead">Gunakan akun superadmin Anda.</p>
        <TextField label="Email" type="email" value={email} onChange={setEmail} rules={[required(), emailRule]} showErrors={showErrors} autoComplete="username" />
        <div className="auth-pass">
          <TextField
            label="Kata sandi"
            type={show ? 'text' : 'password'}
            value={password}
            onChange={setPassword}
            rules={[required()]}
            showErrors={showErrors}
            autoComplete="current-password"
            onKeyDown={watchCaps}
            onKeyUp={watchCaps}
            onBlur={() => setCaps(false)}
          />
          <button type="button" className="auth-eye" aria-label={show ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'} onClick={() => setShow((s) => !s)}>
            {show ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
          </button>
        </div>
        {caps && <p className="auth-warn">Caps Lock aktif</p>}
        {error && <p className="auth-error" role="alert">{error}</p>}
        <Button type="submit" className="auth-submit" loading={busy}>Masuk</Button>
      </form>
    </AuthLayout>
  );
}
