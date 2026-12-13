import type { ReactNode } from 'react';
import './Card.css';

export function Card({ title, actions, children, padded = true }: { title?: string; actions?: ReactNode; children: ReactNode; padded?: boolean }) {
  return (
    <section className="ui-card">
      {(title || actions) && (
        <div className="ui-card-head">
          {title && <h3>{title}</h3>}
          {actions}
        </div>
      )}
      <div className={padded ? 'ui-card-body' : undefined}>{children}</div>
    </section>
  );
}
