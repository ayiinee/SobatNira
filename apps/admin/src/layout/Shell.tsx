import { useLayoutEffect, useRef, type ReactNode } from 'react';
import type { PlatformMe } from '../api/platform';
import type { Page, Tenant } from '../api/types';
import { supabase } from '../auth/supabase';
import { useRoute } from '../routes';
import { CommandPalette } from './CommandPalette';
import { breadcrumb } from './nav';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';
import { useCached } from './useCached';
import './Shell.css';

export function Shell({ me, email, token, children }: { me: PlatformMe; email: string | null; token: string; children: ReactNode }) {
  const route = useRoute();
  const id = 'id' in route ? route.id : '';
  const tenant = useCached<Tenant>(['tenant', id, token]);
  const support = useCached<{ factoryName?: string }>(['support-status', id, token]);
  const list = useCached<{ pages: Page<Tenant>[] }>(['tenants', token]);
  const tenants = list?.pages.flatMap((p) => p.items).map((t) => ({ id: t.id, name: t.name }));
  const sheet = useRef<HTMLElement>(null);
  useLayoutEffect(() => { sheet.current?.scrollTo(0, 0); }, [route.name, id]);
  const crumbs = breadcrumb(route, { tenant: tenant?.name, factory: support?.factoryName });
  return (
    <div className="frame">
      <Sidebar modules={me.modules} route={route} email={email} onSignOut={() => void supabase.auth.signOut()} />
      <main className="sheet" ref={sheet}>
        <Topbar crumbs={crumbs} search={<CommandPalette modules={me.modules} tenants={tenants} />} />
        <div className="sheet-body">{children}</div>
      </main>
    </div>
  );
}
