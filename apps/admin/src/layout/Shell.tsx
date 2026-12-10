import type { ReactNode } from 'react';
import type { PlatformMe } from '../api/platform';
import { NAV_AREAS, routeHref, useRoute } from '../routes';
import { supabase } from '../auth/supabase';

export function Shell({ me, email, children }: { me: PlatformMe; email: string | null; children: ReactNode }) {
  const route = useRoute();
  const current = route.name === 'tenant' ? 'tenants' : route.name;
  return (
    <div className="shell">
      <aside className="sidebar">
        <h1>SobatNira Superadmin</h1>
        <nav aria-label="Navigasi utama">
          {NAV_AREAS.map((area) => {
            const items = area.items.filter((i) => me.modules.includes(i.module));
            if (area.items.length > 0 && items.length === 0) return null;
            return (
              <section key={area.label}>
                <h2>{area.label}</h2>
                {items.length === 0 ? <p className="muted">Segera hadir</p> : (
                  <ul>
                    {items.map((i) => (
                      <li key={i.route.name}>
                        <a href={routeHref(i.route)} aria-current={current === i.route.name ? 'page' : undefined}>{i.label}</a>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </nav>
        <p className="muted">{email}</p>
        <button onClick={() => void supabase.auth.signOut()}>Keluar</button>
      </aside>
      <main>{children}</main>
    </div>
  );
}
