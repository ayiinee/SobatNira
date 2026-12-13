import type { ReactNode } from 'react';
import './Badge.css';

export function Badge({ tone, children }: { tone: 'neutral' | 'ok' | 'warn' | 'danger'; children: ReactNode }) {
  return <span className={`ui-badge ui-badge-${tone}`}>{children}</span>;
}
