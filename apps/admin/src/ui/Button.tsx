import type { LucideIcon } from 'lucide-react';
import { Loader2 } from 'lucide-react';
import type { ButtonHTMLAttributes } from 'react';
import './Button.css';

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
  loading?: boolean;
  icon?: LucideIcon;
};

export function Button({ variant = 'primary', size = 'md', loading, icon: Icon, children, className, disabled, type = 'button', ...rest }: Props) {
  return (
    <button
      type={type}
      {...rest}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`ui-btn ui-btn-${variant} ui-btn-${size} ${className ?? ''}`}
    >
      {loading ? <Loader2 className="ui-btn-spin" size={16} aria-hidden /> : Icon ? <Icon size={16} aria-hidden /> : null}
      {/* label stays rendered while loading so the width is fixed */}
      <span>{children}</span>
    </button>
  );
}
