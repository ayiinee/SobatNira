import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { fetchPlatformMe, PlatformAccessError } from './api/platform';
import { LoginPage } from './auth/LoginPage';
import { MfaEnrollPage } from './auth/MfaEnrollPage';
import { MfaVerifyPage } from './auth/MfaVerifyPage';
import { nextAuthStep, type AuthLevel, type AuthStep } from './auth/auth-step';
import { supabase } from './auth/supabase';

type AuthState = { step: AuthStep; token: string | null; email: string | null };

export function App() {
  const [state, setState] = useState<AuthState | null>(null);

  const refresh = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    setState({
      step: nextAuthStep({
        hasSession: !!session,
        currentLevel: (aal?.currentLevel ?? null) as AuthLevel,
        nextLevel: (aal?.nextLevel ?? null) as AuthLevel,
      }),
      token: session?.access_token ?? null,
      email: session?.user.email ?? null,
    });
  }, []);

  useEffect(() => {
    void refresh();
    const { data } = supabase.auth.onAuthStateChange(() => void refresh());
    return () => data.subscription.unsubscribe();
  }, [refresh]);

  if (!state) return <p>Memuat…</p>;
  switch (state.step) {
    case 'login':
      return <LoginPage />;
    case 'enroll-mfa':
      return <MfaEnrollPage onDone={refresh} />;
    case 'verify-mfa':
      return <MfaVerifyPage onDone={refresh} />;
    case 'ready':
      return <Dashboard token={state.token!} email={state.email} />;
  }
}

function Dashboard({ token, email }: { token: string; email: string | null }) {
  const me = useQuery({
    queryKey: ['platform-me', token],
    queryFn: () => fetchPlatformMe(token),
    retry: false,
  });
  const signOut = () => void supabase.auth.signOut();

  if (me.isPending) return <p>Memuat…</p>;
  if (me.isError) {
    const denied = me.error instanceof PlatformAccessError && me.error.status === 403;
    return (
      <div>
        <p role="alert">{denied ? 'Akun ini tidak memiliki akses superadmin.' : 'Gagal memuat data. Coba lagi nanti.'}</p>
        <button onClick={signOut}>Keluar</button>
      </div>
    );
  }
  return (
    <div>
      <h1>SobatNira Superadmin</h1>
      <p>{email} ({me.data.role})</p>
      <nav>
        <ul>
          {me.data.modules.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      </nav>
      <button onClick={signOut}>Keluar</button>
    </div>
  );
}
