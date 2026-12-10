import { useInfiniteQuery } from '@tanstack/react-query';
import { apiErrorMessage, platformGet } from '../api/client';
import type { Page, Tenant } from '../api/types';
import { DataTable } from '../components/DataTable';
import { fmtDate, fmtNumber } from '../lib/format';
import { routeHref } from '../routes';

export function TenantsPage({ token }: { token: string }) {
  const q = useInfiniteQuery({
    queryKey: ['tenants', token],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => platformGet<Page<Tenant>>('/platform/tenants', token, { cursor: pageParam, limit: '50' }),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
    retry: false,
  });
  if (q.isPending) return <p>Memuat…</p>;
  if (q.isError) return <p role="alert">{apiErrorMessage(q.error)}</p>;
  return (
    <div>
      <h2>Tenant & pabrik</h2>
      <DataTable<Tenant>
        rows={q.data.pages.flatMap((p) => p.items)}
        csvName="tenant.csv"
        empty="Belum ada tenant."
        onRowClick={(t) => { location.hash = routeHref({ name: 'tenant', id: t.id }); }}
        columns={[
          { id: 'name', header: 'Nama', accessorFn: (t) => t.name },
          { id: 'status', header: 'Status', accessorFn: (t) => (t.isActive ? 'Aktif' : 'Nonaktif') },
          { id: 'factories', header: 'Jumlah pabrik', accessorFn: (t) => t.factories.length, cell: (c) => fmtNumber(c.getValue<number>()) },
          { id: 'lastApproved', header: 'Nota sah terakhir', accessorFn: (t) => t.lastApprovedAt, cell: (c) => fmtDate(c.getValue<string | null>()) },
          { id: 'createdAt', header: 'Dibuat', accessorFn: (t) => t.createdAt, cell: (c) => fmtDate(c.getValue<string>()) },
        ]}
      />
      {q.hasNextPage && (
        <button onClick={() => void q.fetchNextPage()} disabled={q.isFetchingNextPage}>Muat lagi</button>
      )}
    </div>
  );
}
