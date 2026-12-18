import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ScrollText } from 'lucide-react';
import { platformGet } from '../api/client';
import type { AuditEntry, Page } from '../api/types';
import { DataTable } from '../components/DataTable';
import { presetRange, RangePicker, type DateRange } from '../components/RangePicker';
import { fmtDate } from '../lib/format';
import { Button, ErrorState, PageHeader, SkeletonRows } from '../ui';
import './ops.css';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function AuditPage({ token }: { token: string }) {
  const [range, setRange] = useState<DateRange>(() => presetRange(30));
  const [tenantInput, setTenantInput] = useState('');
  const tenant = tenantInput.trim();
  const invalid = tenant !== '' && !UUID.test(tenant); // the API answers 400 for a non-UUID tenantId
  const q = useInfiniteQuery({
    queryKey: ['audit', range, tenant, token],
    queryFn: ({ pageParam }) => platformGet<Page<AuditEntry>>('/platform/audit', token,
      { from: range.from, to: range.to, tenantId: tenant || undefined, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: !invalid,
    retry: false,
  });
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div>
      <PageHeader title="Log audit" subtitle="Setiap aksi tulis tercatat dengan pelaku dan alasannya." actions={(
        <div className="an-controls">
          <RangePicker value={range} onChange={setRange} />
          <label>ID tenant
            <input value={tenantInput} onChange={(e) => setTenantInput(e.target.value)} placeholder="UUID tenant (opsional)"
              aria-invalid={invalid || undefined} />
          </label>
        </div>
      )} />
      {invalid && <p className="op-error" role="alert">ID tenant harus berupa UUID.</p>}
      {!invalid && (q.isPending ? <SkeletonRows rows={6} /> : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : (
        <div className="an">
          <DataTable<AuditEntry>
            rows={rows}
            csvName={`audit-${range.from}_${range.to}.csv`}
            empty="Belum ada catatan audit pada rentang ini."
            emptyIcon={ScrollText}
            columns={[
              { id: 'action', header: 'Aksi', accessorFn: (a) => a.action },
              { id: 'actor', header: 'Pelaku', accessorFn: (a) => a.actorEmail ?? '—' },
              { id: 'target', header: 'Target', accessorFn: (a) => a.targetFactoryId ?? a.targetTenantId ?? '—' },
              { id: 'reason', header: 'Alasan', accessorFn: (a) => a.reason ?? '—' },
              { id: 'at', header: 'Waktu', accessorFn: (a) => a.createdAt, cell: (c) => fmtDate(c.getValue<string>()) },
            ]}
          />
          {q.hasNextPage && <Button className="op-more" variant="secondary" onClick={() => void q.fetchNextPage()} loading={q.isFetchingNextPage}>Muat lagi</Button>}
        </div>
      ))}
    </div>
  );
}
