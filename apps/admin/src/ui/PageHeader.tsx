import type { ReactNode } from 'react';
import './PageHeader.css';

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="ui-ph">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions ? <div className="ui-ph-actions">{actions}</div> : null}
    </header>
  );
}
