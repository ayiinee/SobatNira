import { useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Plus } from 'lucide-react';
import { platformGet, platformSend } from '../api/client';
import type { Page, Tenant } from '../api/types';
import { ActionDialog } from '../components/ActionDialog';
import { DataTable } from '../components/DataTable';
import { fmtDate, fmtNumber } from '../lib/format';
import { FactoryHealth, factoryHealth } from './factory-health';
import { routeHref } from '../routes';
import { Badge, Button, ErrorState, PageHeader, SkeletonRows } from '../ui';
import './ops.css';

export function TenantsPage({ token, modules }: { token: string; modules: string[] }) {
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  const q = useInfiniteQuery({
    queryKey: ['tenants', token],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => platformGet<Page<Tenant>>('/platform/tenants', token, { cursor: pageParam, limit: '50' }),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
    retry: false,
  });
  return (
    <div>
      <PageHeader title="Tenant & pabrik" subtitle="Pelanggan, pabriknya, dan kapan nota terakhir disahkan."
        actions={modules.includes('tenants') && <Button icon={Plus} onClick={() => setCreating(true)}>Tambah tenant</Button>} />
      {creating && (
        <ActionDialog
          title="Tambah tenant" confirmLabel="Buat tenant" reasonRequired={false} successMessage="Tenant dibuat."
          fields={[{ name: 'name', label: 'Nama tenant' }]}
          onClose={() => setCreating(false)}
          onSubmit={async (v, reason, key) => {
            const r = await platformSend<{ id?: string } | undefined>('POST', '/platform/tenants', token, { name: v.name, reason }, { idempotencyKey: key });
            setCreated(r?.id ?? null);
            await qc.invalidateQueries({ queryKey: ['tenants'] });
          }}
        />
      )}
      {q.isPending ? <SkeletonRows rows={6} /> : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : (
        <div className="an">
          <DataTable<Tenant>
            rows={q.data.pages.flatMap((p) => p.items)}
            csvName="tenant.csv"
            empty="Belum ada tenant."
            emptyIcon={Building2}
            highlightId={(t) => t.id === created}
            onRowClick={(t) => { location.hash = routeHref({ name: 'tenant', id: t.id }); }}
            columns={[
              { id: 'name', header: 'Nama', accessorFn: (t) => t.name },
              { id: 'status', header: 'Status', accessorFn: (t) => (t.isActive ? 'Aktif' : 'Disuspend'),
                cell: (c) => <Badge tone={c.row.original.isActive ? 'ok' : 'danger'}>{c.getValue<string>()}</Badge> },
              { id: 'factories', header: 'Jumlah pabrik', accessorFn: (t) => t.factories.length, cell: (c) => fmtNumber(c.getValue<number>()) },
              { id: 'health', header: 'Kesehatan pabrik', accessorFn: (t) => factoryHealth(t.factories).map((b) => b.label).join(', '),
                cell: (c) => <FactoryHealth factories={c.row.original.factories} /> },
              { id: 'lastApproved', header: 'Nota sah terakhir', accessorFn: (t) => t.lastApprovedAt, cell: (c) => fmtDate(c.getValue<string | null>()) },
              { id: 'createdAt', header: 'Dibuat', accessorFn: (t) => t.createdAt, cell: (c) => fmtDate(c.getValue<string>()) },
            ]}
          />
          {q.hasNextPage && (
            <Button className="op-more" variant="secondary" onClick={() => void q.fetchNextPage()} loading={q.isFetchingNextPage}>Muat lagi</Button>
          )}
        </div>
      )}
    </div>
  );
}
