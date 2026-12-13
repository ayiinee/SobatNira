import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { apiErrorMessage } from './api/client';
import { fetchPlatformMe } from './api/platform';
import { LoginPage } from './auth/LoginPage';
import { MfaEnrollPage } from './auth/MfaEnrollPage';
import { MfaVerifyPage } from './auth/MfaVerifyPage';
import { nextAuthStep, type AuthLevel, type AuthStep } from './auth/auth-step';
import { supabase } from './auth/supabase';
import { PREVIEW, previewScreen } from './preview/flag';
import { Shell } from './layout/Shell';
import { AdoptionPage } from './pages/AdoptionPage';
import { AiQualityPage } from './pages/AiQualityPage';
import { AuditPage } from './pages/AuditPage';
import { CostsPage } from './pages/CostsPage';
import { InvoicesPage } from './pages/InvoicesPage';
import { PlansPage } from './pages/PlansPage';
import { QuotaPage } from './pages/QuotaPage';
import { SettingsPage } from './pages/SettingsPage';
import { UsagePage } from './pages/UsagePage';
import { SystemPage } from './pages/SystemPage';
import { TenantDetailPage } from './pages/TenantDetailPage';
import { SupportPage } from './pages/SupportPage';
import { TenantsPage } from './pages/TenantsPage';
import { OverviewPage } from './pages/OverviewPage';
import { RevenuePage } from './pages/RevenuePage';
import { useRoute, useRouteQuery } from './routes';

type AuthState = { step: AuthStep; token: string | null; email: string | null };

const PREVIEW_READY: AuthState = { step: 'ready', token: 'preview', email: 'tim@example.com' };

// Preview skips Supabase: ?screen= picks an auth screen, otherwise go straight to the dashboard.
function previewInitial(): AuthState {
  const step = ({ login: 'login', enroll: 'enroll-mfa', verify: 'verify-mfa' } as const)[previewScreen() ?? 'login'];
  return previewScreen() ? { ...PREVIEW_READY, step } : PREVIEW_READY;
}

export function App() {
  const [state, setState] = useState<AuthState | null>(PREVIEW ? previewInitial() : null);

  const refresh = useCallback(async () => {
    if (PREVIEW) { setState(PREVIEW_READY); return; } // auth screens in preview just continue to the dashboard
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
    if (PREVIEW) return;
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
    return (
      <div>
        <p role="alert">{apiErrorMessage(me.error)}</p>
        <button onClick={signOut}>Keluar</button>
      </div>
    );
  }
  return (
    <Shell me={me.data} email={email}>
      <PageByPeriod token={token} modules={me.data.modules} />
    </Shell>
  );
}

// Re-mount the page when the route or its period query changes, so state re-initialises from the new query.
function PageByPeriod({ token, modules }: { token: string; modules: string[] }) {
  const route = useRoute();
  const query = useRouteQuery();
  const key = `${route.name}:${'id' in route ? route.id : ''}:${new URLSearchParams(query).toString()}`;
  return <Page key={key} token={token} modules={modules} />;
}

function Page({ token, modules }: { token: string; modules: string[] }) {
  const route = useRoute();
  switch (route.name) {
    case 'overview': return <OverviewPage token={token} />;
    case 'revenue': return <RevenuePage token={token} />;
    case 'tenants': return <TenantsPage token={token} modules={modules} />;
    case 'tenant': return <TenantDetailPage token={token} id={route.id} modules={modules} />;
    case 'support': return <SupportPage token={token} factoryId={route.id} />;
    case 'adoption': return <AdoptionPage token={token} />;
    case 'ai-quality': return <AiQualityPage token={token} />;
    case 'usage': return <UsagePage token={token} />;
    case 'costs': return <CostsPage token={token} />;
    case 'plans': return <PlansPage token={token} />;
    case 'quota': return <QuotaPage token={token} />;
    case 'invoices': return <InvoicesPage token={token} />;
    case 'settings': return <SettingsPage token={token} />;
    case 'system': return <SystemPage token={token} />;
    case 'audit': return <AuditPage token={token} />;
  }
}
