import { useState } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiErrorMessage, platformGet, platformSend } from '../api/client';
import type { AuditEntry, FactoryUser, Page, Plan, QuotaItem, Tenant } from '../api/types';
import { ActionDialog, type DialogField } from '../components/ActionDialog';
import { DataTable } from '../components/DataTable';
import { fmtDate } from '../lib/format';
import { routeHref } from '../routes';

interface Action {
  title: string; confirmLabel: string; reasonRequired: boolean; fields?: DialogField[];
  run: (values: Record<string, string>, reason: string, key: string) => Promise<void>;
}

export function TenantDetailPage({ token, id, modules }: { token: string; id: string; modules: string[] }) {
  const qc = useQueryClient();
  const [action, setAction] = useState<Action | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const canTenants = modules.includes('tenants'), canUsers = modules.includes('users'), canPlans = modules.includes('plans');
  const canSupport = modules.includes('support-access');
  const refresh = () => Promise.all([
    qc.invalidateQueries({ queryKey: ['tenants'] }),
    qc.invalidateQueries({ queryKey: ['tenant', id] }),
    qc.invalidateQueries({ queryKey: ['factory-users'] }),
    qc.invalidateQueries({ queryKey: ['tenant-audit'] }),
    qc.invalidateQueries({ queryKey: ['audit'] }),
  ]);
  const post = async (path: string, body: Record<string, unknown>, key: string) => {
    const res = await platformSend<Record<string, unknown>>('POST', path, token, body, { idempotencyKey: key });
    await refresh();
    return res;
  };
  const toggle = (what: string, path: string, active: boolean): Action => ({
    title: `${active ? 'Aktifkan' : 'Suspend'} ${what}`,
    confirmLabel: active ? 'Aktifkan' : 'Suspend',
    reasonRequired: !active,
    run: async (_v, reason, key) => { setNotice(null); await post(`${path}/${active ? 'activate' : 'suspend'}`, { reason }, key); },
  });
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
  const month = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }).slice(0, 7);
  const quota = useQuery({
    queryKey: ['quota', month, token],
    queryFn: () => platformGet<{ items: QuotaItem[] }>('/platform/quota', token, { month }),
    enabled: canPlans,
    retry: false,
  });
  const plans = useQuery({
    queryKey: ['plans', token],
    queryFn: () => platformGet<{ items: Plan[] }>('/platform/plans', token),
    enabled: canPlans,
    retry: false,
  });
  const activePlans = plans.data?.items.filter((p) => p.isActive) ?? [];
  const subscribe = (f: { id: string; name: string }): Action => ({
    title: `Atur paket: ${f.name}`, confirmLabel: 'Simpan paket', reasonRequired: false,
    fields: [
      { name: 'planId', label: 'Paket', type: 'select', options: activePlans.map((p): [string, string] => [p.id, `${p.name} (${p.code})`]) },
      { name: 'status', label: 'Status', type: 'select', options: [['ACTIVE', 'Aktif'], ['TRIAL', 'Uji coba']] },
      { name: 'startsOn', label: 'Mulai', type: 'date', initial: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }) },
    ],
    run: async (v, reason, key) => {
      setNotice(null);
      await post(`/platform/factories/${f.id}/subscriptions`, { planId: v.planId, status: v.status, startsOn: v.startsOn, reason }, key);
      await qc.invalidateQueries({ queryKey: ['quota'] });
    },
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
      {notice && <p role="status">{notice}</p>}
      {canTenants && (
        <p>
          <button onClick={() => setAction(toggle('tenant', `/platform/tenants/${id}`, !t.isActive))}>{t.isActive ? 'Suspend' : 'Aktifkan'}</button>{' '}
          <button onClick={() => setAction({
            title: 'Tambah pabrik', confirmLabel: 'Tambah pabrik', reasonRequired: false,
            fields: [{ name: 'name', label: 'Nama pabrik' }],
            run: async (v, reason, key) => { setNotice(null); await post(`/platform/tenants/${id}/factories`, { name: v.name, reason }, key); },
          })}>Tambah pabrik</button>
        </p>
      )}

      <h3>Pabrik</h3>
      <DataTable
        rows={t.factories}
        csvName={`pabrik-${id}.csv`}
        empty="Belum ada pabrik."
        columns={[
          { id: 'name', header: 'Nama', accessorFn: (f) => f.name },
          { id: 'status', header: 'Status', accessorFn: (f) => (f.isActive ? 'Aktif' : 'Nonaktif') },
          { id: 'lastApproved', header: 'Nota sah terakhir', accessorFn: (f) => f.lastApprovedAt, cell: (c) => fmtDate(c.getValue<string | null>()) },
          ...(canTenants ? [{
            id: 'actions', header: 'Aksi', accessorFn: (f: Tenant['factories'][number]) => f.id,
            enableSorting: false,
            cell: (c: { row: { original: Tenant['factories'][number] } }) => {
              const f = c.row.original;
              return <button onClick={() => setAction(toggle(`pabrik ${f.name}`, `/platform/factories/${f.id}`, !f.isActive))}>{f.isActive ? 'Suspend' : 'Aktifkan'}</button>;
            },
          }] : []),
        ]}
      />

      {t.factories.map((f, i) => {
        const u = users[i];
        return (
          <section key={f.id}>
            <h3>User: {f.name}</h3>
            {canSupport && <p><a href={routeHref({ name: 'support', id: f.id })}>Akses support</a></p>}
            {canPlans && (() => {
              const sub = quota.data?.items.find((x) => x.factoryId === f.id);
              return (
                <p>
                  {quota.isError ? <span role="alert">{apiErrorMessage(quota.error)}</span>
                    : <>Paket: {quota.isPending ? 'Memuat…' : sub?.plan ? `${sub.plan.name} (${sub.status})` : 'Tanpa paket'}</>}{' '}
                  <button disabled={activePlans.length === 0} onClick={() => setAction(subscribe(f))}>Atur paket</button>
                </p>
              );
            })()}
            {canUsers && (
              <p><button onClick={() => setAction({
                title: `Undang anggota: ${f.name}`, confirmLabel: 'Undang', reasonRequired: false,
                fields: [
                  { name: 'email', label: 'Email', type: 'email' },
                  { name: 'role', label: 'Peran', type: 'select', options: [['owner', 'Owner'], ['admin', 'Admin']] },
                ],
                run: async (v, reason, key) => {
                  const r = await post('/platform/invitations', { factoryId: f.id, email: v.email, role: v.role, reason }, key);
                  setNotice(r.inviteSent ? 'Undangan terkirim.' : 'Akun sudah ada; akses ditambahkan.');
                },
              })}>Undang anggota</button></p>
            )}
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
                  ...(canUsers ? [{
                    id: 'actions', header: 'Aksi', accessorFn: (x: FactoryUser) => x.id, enableSorting: false,
                    cell: (c: { row: { original: FactoryUser } }) => {
                      const x = c.row.original;
                      if (x.kind !== 'member') return null; // operators are managed via operator_contacts
                      const base = `/platform/factories/${f.id}/members/${x.id}`;
                      return <button onClick={() => setAction({ ...toggle(`anggota ${x.display}`, base, !x.isActive),
                        title: `${x.isActive ? 'Nonaktifkan' : 'Aktifkan'} anggota ${x.display}`,
                        confirmLabel: x.isActive ? 'Nonaktifkan' : 'Aktifkan',
                        run: async (_v, reason, key) => { setNotice(null); await post(`${base}/${x.isActive ? 'deactivate' : 'activate'}`, { reason }, key); },
                      })}>{x.isActive ? 'Nonaktifkan' : 'Aktifkan'}</button>;
                    },
                  }] : []),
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
      {action && (
        <ActionDialog
          title={action.title} confirmLabel={action.confirmLabel} reasonRequired={action.reasonRequired}
          fields={action.fields} onClose={() => setAction(null)} onSubmit={action.run}
        />
      )}
    </div>
  );
}
