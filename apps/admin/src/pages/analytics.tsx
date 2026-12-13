import type { CSSProperties, ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { ErrorState, Skeleton } from '../ui';
import './analytics.css';

// Money arrives as a decimal string; Stat animates numbers.
export const num = (v: string | null): number | null => (v === null ? null : Number(v));

export const cols = (n: number) => ({ '--cols': n }) as CSSProperties;

// Same outline as the loaded page: stat row, optional chart, table rows.
export function PageSkeleton({ stats, hero, chart }: { stats: number; hero?: boolean; chart?: boolean }) {
  return (
    <div className="an" role="status" aria-label="Memuat">
      <div className={`an-stats${hero ? ' an-stats-hero' : ''}`} style={cols(stats)}>
        {Array.from({ length: stats }, (_, i) => (
          <div key={i} className="an-skel-card"><Skeleton width="45%" height={12} /><Skeleton width="70%" height={26} /></div>
        ))}
      </div>
      {chart && <div className="an-skel-card"><Skeleton width="25%" height={14} /><Skeleton height={240} radius={10} /></div>}
      <div className="an-skel-card">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} height={18} />)}</div>
    </div>
  );
}

// Loading → skeleton, error → ErrorState with retry, otherwise the page body.
export function QueryBody<T>({ q, skeleton, children }: { q: UseQueryResult<T>; skeleton: ReactNode; children: (data: T) => ReactNode }) {
  if (q.isPending) return <>{skeleton}</>;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  return <>{children(q.data)}</>;
}

export function Section({ title, meta, children }: { title: string; meta?: ReactNode; children: ReactNode }) {
  return (
    <section className="an-section">
      <h3>{title}{meta && <small>{meta}</small>}</h3>
      {children}
    </section>
  );
}
