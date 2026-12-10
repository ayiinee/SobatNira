import { useState, type FormEvent } from 'react';
import { supabase } from './supabase';

export function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) setError('Email atau kata sandi salah.');
    setBusy(false);
  }

  return (
    <form onSubmit={submit}>
      <h1>Masuk Superadmin</h1>
      <label>
        Email
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" />
      </label>
      <label>
        Kata sandi
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
      </label>
      {error && <p role="alert">{error}</p>}
      <button disabled={busy}>Masuk</button>
    </form>
  );
}
