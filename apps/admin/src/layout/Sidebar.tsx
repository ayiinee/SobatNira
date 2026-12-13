import { LogOut } from 'lucide-react';
import { motion } from 'motion/react';
import { routeHref, type Route } from '../routes';
import { Tip } from '../ui';
import { visibleNav } from './nav';

export function Sidebar({ modules, route, email, onSignOut }: { modules: string[]; route: Route; email: string | null; onSignOut: () => void }) {
  const current = route.name === 'tenant' || route.name === 'support' ? 'tenants' : route.name;
  return (
    <aside className="side">
      <div className="side-brand"><i aria-hidden />SobatNira<small>Superadmin</small></div>
      <nav aria-label="Navigasi utama" className="side-nav">
        {visibleNav(modules).map((g) => (
          <section key={g.label}>
            <h2 className="side-grp">{g.label}</h2>
            {g.items.map((i) => {
              const on = current === i.route.name;
              return (
                <a key={i.route.name} href={routeHref(i.route)} className={`side-item${on ? ' on' : ''}`} aria-current={on ? 'page' : undefined}>
                  {on && <motion.div layoutId="nav-pill" className="side-pill" transition={{ type: 'spring', stiffness: 520, damping: 42 }} />}
                  <i.icon size={16} aria-hidden />
                  <span>{i.label}</span>
                </a>
              );
            })}
          </section>
        ))}
      </nav>
      <div className="side-me">
        <span className="side-avatar" aria-hidden>{(email?.[0] ?? '?').toUpperCase()}</span>
        <span className="side-email" title={email ?? undefined}>{email}</span>
        <Tip content="Keluar">
          <button type="button" className="side-out" aria-label="Keluar" onClick={onSignOut}><LogOut size={16} aria-hidden /></button>
        </Tip>
      </div>
    </aside>
  );
}
