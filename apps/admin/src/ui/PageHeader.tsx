import type { ReactNode } from 'react';
import './PageHeader.css';

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <header className="ui-ph">
      <div>
        <h2>{title}</h2>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions && <div className="ui-ph-actions">{actions}</div>}
    </header>
  );
}
