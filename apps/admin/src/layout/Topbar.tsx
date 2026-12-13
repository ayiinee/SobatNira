import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

export function Topbar({ crumbs, search }: { crumbs: { label: string; href?: string }[]; search: ReactNode }) {
  return (
    <header className="topbar">
      <nav aria-label="Lokasi" className="crumbs">
        {crumbs.map((c, i) => (
          <span key={i} className="crumb">
            {i > 0 && <ChevronRight size={14} aria-hidden />}
            {c.href ? <a href={c.href}>{c.label}</a> : <span aria-current={i === crumbs.length - 1 ? 'page' : undefined}>{c.label}</span>}
          </span>
        ))}
      </nav>
      {search}
    </header>
  );
}
