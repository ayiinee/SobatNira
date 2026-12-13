import type { ReactNode } from 'react';
import { Tip } from './Tip';
import { useCountUp } from './useCountUp';
import './Stat.css';

export function Stat({ label, value, format, note, tone = 'plain', href, tip }: {
  label: string; value: number | null; format: (n: number) => string; note?: ReactNode; tone?: 'hero' | 'plain'; href?: string; tip?: string;
}) {
  const n = useCountUp(value);
  const body = (
    <>
      <span className="ui-stat-label">{label}</span>
      <b className="ui-stat-value">{n === null ? '—' : format(n === value || !Number.isInteger(value) ? n : Math.round(n))}</b>
      {note && <span className="ui-stat-note">{note}</span>}
    </>
  );
  const cls = `ui-stat ui-stat-${tone}`;
  const el = href ? <a className={cls} href={href}>{body}</a> : <div className={cls} tabIndex={tip ? 0 : undefined}>{body}</div>;
  return tip ? <Tip content={tip}>{el}</Tip> : el;
}
