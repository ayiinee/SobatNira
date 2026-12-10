import { useQueries, useQuery } from '@tanstack/react-query';
import { apiErrorMessage, platformGet } from '../api/client';
import type { AuditEntry, FactoryUser, Page, Tenant } from '../api/types';
import { DataTable } from '../components/DataTable';
import { fmtDate } from '../lib/format';
import { routeHref } from '../routes';

export function TenantDetailPage({ token, id }: { token: string; id: string }) {
  const tenant = useQuery({
    queryKey: ['tenant', id, token],
    queryFn: () => platformGet<Tenant>(`/platform/tenants/${id}`, token),
    retry: false,
  });
  // Default audit range (last 30 days), newest 20 entries for this tenant.
  const audit = useQuery({
    queryKey: ['tenant-audit', id, token],
    queryFn: () => platformGet<Page<AuditEntry>>('/platform/audit', token, { tenantId: id, limit: '20' }),
    retry: false,
  });
  const users = useQueries({
    queries: (tenant.data?.factories ?? []).map((f) => ({
      queryKey: ['factory-users', f.id, token],
      queryFn: () => platformGet<{ items: FactoryUser[] }>(`/platform/factories/${f.id}/users`, token),
      retry: false,
    })),
  });

  if (tenant.isPending) return <p>Memuat…</p>;
  if (tenant.isError) return <p role="alert">{apiErrorMessage(tenant.error)}</p>;
  const t = tenant.data;
  return (
    <div>
      <p><a href={routeHref({ name: 'tenants' })}>← Daftar tenant</a></p>
      <h2>{t.name}</h2>
      <dl>
        <dt>Status</dt><dd>{t.isActive ? 'Aktif' : 'Nonaktif'}</dd>
        <dt>Anggota</dt><dd>{t.memberCount ?? '—'}</dd>
        <dt>Dibuat</dt><dd>{fmtDate(t.createdAt)}</dd>
        <dt>Nota sah terakhir</dt><dd>{fmtDate(t.lastApprovedAt)}</dd>
      </dl>

      <h3>Pabrik</h3>
      <DataTable
        rows={t.factories}
        csvName={`pabrik-${id}.csv`}
        empty="Belum ada pabrik."
        columns={[
          { id: 'name', header: 'Nama', accessorFn: (f) => f.name },
          { id: 'status', header: 'Status', accessorFn: (f) => (f.isActive ? 'Aktif' : 'Nonaktif') },
          { id: 'lastApproved', header: 'Nota sah terakhir', accessorFn: (f) => f.lastApprovedAt, cell: (c) => fmtDate(c.getValue<string | null>()) },
        ]}
      />

      {t.factories.map((f, i) => {
        const u = users[i];
        return (
          <section key={f.id}>
            <h3>User: {f.name}</h3>
            {!u || u.isPending ? <p>Memuat…</p> : u.isError ? <p role="alert">{apiErrorMessage(u.error)}</p> : (
              <DataTable<FactoryUser>
                rows={u.data.items}
                csvName={`user-${f.id}.csv`}
                empty="Belum ada user."
                columns={[
                  { id: 'display', header: 'User', accessorFn: (x) => x.display },
                  { id: 'kind', header: 'Jenis', accessorFn: (x) => (x.kind === 'member' ? 'Anggota' : 'Operator') },
                  { id: 'role', header: 'Peran', accessorFn: (x) => x.role },
                  { id: 'status', header: 'Status', accessorFn: (x) => (x.isActive ? 'Aktif' : 'Nonaktif') },
                  { id: 'lastActivity', header: 'Aktivitas terakhir', accessorFn: (x) => x.lastActivityAt, cell: (c) => fmtDate(c.getValue<string | null>()) },
                  { id: 'mismatch', header: 'Catatan', accessorFn: (x) => (x.mismatch ? 'Akses review tidak sinkron' : '') },
                ]}
              />
            )}
          </section>
        );
      })}

      <h3>Audit terbaru</h3>
      {audit.isPending ? <p>Memuat…</p> : audit.isError ? <p role="alert">{apiErrorMessage(audit.error)}</p> : (
        <DataTable<AuditEntry>
          rows={audit.data.items}
          csvName={`audit-${id}.csv`}
          empty="Belum ada entri audit."
          columns={[
            { id: 'createdAt', header: 'Waktu', accessorFn: (a) => a.createdAt, cell: (c) => fmtDate(c.getValue<string>()) },
            { id: 'actor', header: 'Aktor', accessorFn: (a) => a.actorEmail },
            { id: 'action', header: 'Aksi', accessorFn: (a) => a.action },
            { id: 'reason', header: 'Alasan', accessorFn: (a) => a.reason },
          ]}
        />
      )}
    </div>
  );
}
