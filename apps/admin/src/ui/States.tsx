import type { LucideIcon } from 'lucide-react';
import { AlertCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { apiErrorMessage } from '../api/client';
import { Button } from './Button';
import './States.css';

export function EmptyState({ icon: Icon, title, body, action }: { icon: LucideIcon; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="ui-state">
      <Icon size={28} aria-hidden />
      <strong>{title}</strong>
      {body && <p>{body}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className="ui-state ui-state-error" role="alert">
      <AlertCircle size={28} aria-hidden />
      <p>{apiErrorMessage(error)}</p>
      <Button variant="secondary" onClick={onRetry}>Coba lagi</Button>
    </div>
  );
}
