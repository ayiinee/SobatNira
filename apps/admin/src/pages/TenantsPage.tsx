import { useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { apiErrorMessage, platformGet, platformSend } from '../api/client';
import type { Page, Tenant } from '../api/types';
import { ActionDialog } from '../components/ActionDialog';
import { DataTable } from '../components/DataTable';
import { fmtDate, fmtNumber } from '../lib/format';
import { routeHref } from '../routes';

export function TenantsPage({ token, modules }: { token: string; modules: string[] }) {
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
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
      {modules.includes('tenants') && <p><button onClick={() => setCreating(true)}>Tenant baru</button></p>}
      {creating && (
        <ActionDialog
          title="Tenant baru" confirmLabel="Buat tenant" reasonRequired={false}
          fields={[{ name: 'name', label: 'Nama tenant' }]}
          onClose={() => setCreating(false)}
          onSubmit={async (v, reason, key) => {
            await platformSend('POST', '/platform/tenants', token, { name: v.name, reason }, { idempotencyKey: key });
            await qc.invalidateQueries({ queryKey: ['tenants'] });
          }}
        />
      )}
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
