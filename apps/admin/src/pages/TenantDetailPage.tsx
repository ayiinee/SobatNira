import { useState } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Factory as FactoryIcon, History, Users } from 'lucide-react';
import { apiErrorMessage, platformGet, platformSend } from '../api/client';
import type { AuditEntry, FactoryUser, Page, Plan, QuotaItem, Tenant } from '../api/types';
import { ActionDialog, type DialogAction } from '../components/ActionDialog';
import { DataTable } from '../components/DataTable';
import { downloadCsv, toCsv, type CsvColumn } from '../lib/csv';
import { fmtAgo, fmtDate, fmtNumber } from '../lib/format';
import { routeHref } from '../routes';
import { Badge, Button, Card, EmptyState, ErrorState, Skeleton, SkeletonRows } from '../ui';
import './ops.css';

type Factory = Tenant['factories'][number];
type UserRow = FactoryUser & { factoryId: string; factoryName: string };

// Same columns (raw values) as the former DataTables, so the CSV files keep their shape.
const AUDIT_CSV: CsvColumn<AuditEntry>[] = [
  { header: 'Waktu', value: (a) => a.createdAt }, { header: 'Aktor', value: (a) => a.actorEmail },
  { header: 'Aksi', value: (a) => a.action }, { header: 'Alasan', value: (a) => a.reason },
];
const factoryCsv = (withActions: boolean): CsvColumn<Factory>[] => [
  { header: 'Nama', value: (f) => f.name }, { header: 'Status', value: (f) => (f.isActive ? 'Aktif' : 'Nonaktif') },
  { header: 'Nota sah terakhir', value: (f) => f.lastApprovedAt }, ...(withActions ? [{ header: 'Aksi', value: (f: Factory) => f.id }] : []),
];

function CsvButton<T>({ label, name, rows, columns }: { label: string; name: string; rows: T[]; columns: CsvColumn<T>[] }) {
  return <Button variant="ghost" size="sm" icon={Download} aria-label={label} disabled={rows.length === 0}
    onClick={() => downloadCsv(name, toCsv(rows, columns))}>Ekspor CSV</Button>;
}

const LEVEL_TONE = { EXCEEDED: 'danger', WARNING: 'warn' } as const;
const LEVEL_LABEL = { EXCEEDED: 'Terlampaui', WARNING: 'Hampir habis' } as const;

function QuotaBar({ q }: { q: QuotaItem }) {
  const { used, quota } = q.notes;
  if (quota === null) return <small>{fmtNumber(used)} nota, tanpa batas</small>;
  const pct = Math.min(100, quota === 0 ? 100 : (used / quota) * 100);
  return (
    <div className="op-cell">
      <small>{fmtNumber(used)} / {fmtNumber(quota)} nota {q.level && <Badge tone={LEVEL_TONE[q.level]}>{LEVEL_LABEL[q.level]}</Badge>}</small>
      <div className={`op-bar${q.level ? ` op-bar-${LEVEL_TONE[q.level]}` : ''}`} role="meter" aria-label="Kuota nota" aria-valuenow={used} aria-valuemin={0} aria-valuemax={quota}>
        <i style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function TenantDetailPage({ token, id, modules }: { token: string; id: string; modules: string[] }) {
  const qc = useQueryClient();
  const [action, setAction] = useState<DialogAction | null>(null);
  // Set by a run whose result picks the toast text (invitations).
  const [notice, setNotice] = useState<string | null>(null);
  const canTenants = modules.includes('tenants'), canUsers = modules.includes('users'), canPlans = modules.includes('plans');
  const canSupport = modules.includes('support-access');
  const open = (a: DialogAction) => { setNotice(null); setAction(a); };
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
  const toggle = (noun: string, what: string, path: string, active: boolean): DialogAction => ({
    title: `${active ? 'Aktifkan' : 'Suspend'} ${what}`,
    confirmLabel: active ? 'Aktifkan' : 'Suspend',
    reasonRequired: !active,
    successMessage: `${noun} ${active ? 'diaktifkan' : 'disuspend'}.`,
    run: async (_v, reason, key) => { await post(`${path}/${active ? 'activate' : 'suspend'}`, { reason }, key); },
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
  const subscribe = (f: Factory): DialogAction => ({
    title: `Atur paket: ${f.name}`, confirmLabel: 'Simpan paket', reasonRequired: false, successMessage: 'Paket disimpan.',
    fields: [
      { name: 'planId', label: 'Paket', type: 'select', options: activePlans.map((p): [string, string] => [p.id, `${p.name} (${p.code})`]) },
      { name: 'status', label: 'Status', type: 'select', options: [['ACTIVE', 'Aktif'], ['TRIAL', 'Uji coba']] },
      { name: 'startsOn', label: 'Mulai', type: 'date', initial: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }) },
    ],
    run: async (v, reason, key) => {
      await post(`/platform/factories/${f.id}/subscriptions`, { planId: v.planId, status: v.status, startsOn: v.startsOn, reason }, key);
      await qc.invalidateQueries({ queryKey: ['quota'] });
    },
  });
  const invite = (f: Factory): DialogAction => ({
    title: `Undang anggota: ${f.name}`, confirmLabel: 'Undang', reasonRequired: false,
    fields: [
      { name: 'email', label: 'Email', type: 'email' },
      { name: 'role', label: 'Peran', type: 'select', options: [['owner', 'Owner'], ['admin', 'Admin']] },
    ],
    run: async (v, reason, key) => {
      const r = await post('/platform/invitations', { factoryId: f.id, email: v.email, role: v.role, reason }, key);
      setNotice(r.inviteSent ? 'Undangan terkirim.' : 'Akun sudah ada; akses ditambahkan.');
    },
  });
  const factories = tenant.data?.factories ?? [];
  const users = useQueries({
    queries: factories.map((f) => ({
      queryKey: ['factory-users', f.id, token],
      queryFn: () => platformGet<{ items: FactoryUser[] }>(`/platform/factories/${f.id}/users`, token),
      retry: false,
    })),
  });

  if (tenant.isPending) return <SkeletonRows rows={8} />;
  if (tenant.isError) return <ErrorState error={tenant.error} onRetry={() => void tenant.refetch()} />;
  const t = tenant.data;
  const userRows: UserRow[] = factories.flatMap((f, i) => (users[i]?.data?.items ?? []).map((x) => ({ ...x, factoryId: f.id, factoryName: f.name })));
  const userError = users.find((u) => u.isError);
  return (
    <div>
      <header className="ui-ph">
        <div>
          <h2>{t.name}</h2>
          <p><Badge tone={t.isActive ? 'ok' : 'danger'}>{t.isActive ? 'Aktif' : 'Disuspend'}</Badge>{' '}
            Dibuat {fmtDate(t.createdAt)} · {t.memberCount ?? '—'} anggota · nota sah terakhir {fmtDate(t.lastApprovedAt)}</p>
        </div>
        {canTenants && (
          <div className="ui-ph-actions">
            <Button variant="secondary" onClick={() => open({
              title: 'Tambah pabrik', confirmLabel: 'Tambah pabrik', reasonRequired: false, successMessage: 'Pabrik ditambahkan.',
              fields: [{ name: 'name', label: 'Nama pabrik' }],
              run: async (v, reason, key) => { await post(`/platform/tenants/${id}/factories`, { name: v.name, reason }, key); },
            })}>Tambah pabrik</Button>
            <Button variant={t.isActive ? 'danger' : 'primary'} onClick={() => open(toggle('Tenant', 'tenant', `/platform/tenants/${id}`, !t.isActive))}>
              {t.isActive ? 'Suspend' : 'Aktifkan'}
            </Button>
          </div>
        )}
      </header>

      <div className="an">
        <Card title="Pabrik" padded={false}
          actions={<CsvButton label="Ekspor CSV pabrik" name={`pabrik-${id}.csv`} rows={factories} columns={factoryCsv(canTenants)} />}>
          {factories.length === 0 ? <EmptyState icon={FactoryIcon} title="Belum ada pabrik." /> : (
            <div className="op-rows">
              {factories.map((f) => {
                const sub = quota.data?.items.find((x) => x.factoryId === f.id);
                return (
                  <div className="op-row" key={f.id}>
                    <div className="op-cell">
                      <strong>{f.name} <Badge tone={f.isActive ? 'ok' : 'danger'}>{f.isActive ? 'Aktif' : 'Disuspend'}</Badge></strong>
                      <small>Nota sah terakhir {fmtDate(f.lastApprovedAt)}</small>
                    </div>
                    <div className="op-cell">
                      {canPlans && (quota.isError ? <p className="op-error" role="alert">{apiErrorMessage(quota.error)}</p>
                        : quota.isPending ? <Skeleton width="60%" />
                        : <span>{sub?.plan ? sub.plan.name : 'Tanpa paket'} {sub?.status === 'TRIAL' && <Badge tone="neutral">Uji coba</Badge>}</span>)}
                      {canPlans && sub && <QuotaBar q={sub} />}
                    </div>
                    <div className="op-acts">
                      {canPlans && <Button size="sm" variant="ghost" disabled={activePlans.length === 0} onClick={() => open(subscribe(f))}>Atur paket</Button>}
                      {canUsers && <Button size="sm" variant="ghost" onClick={() => open(invite(f))}>Undang anggota</Button>}
                      {canSupport && <a className="ui-btn ui-btn-ghost ui-btn-sm" href={routeHref({ name: 'support', id: f.id })}><span>Akses support</span></a>}
                      {canTenants && (
                        <Button size="sm" variant="ghost" onClick={() => open(toggle('Pabrik', `pabrik ${f.name}`, `/platform/factories/${f.id}`, !f.isActive))}>
                          {f.isActive ? 'Suspend' : 'Aktifkan'}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        <section className="an-section">
          <h3>Anggota & operator</h3>
          {userError && <ErrorState error={userError.error} onRetry={() => void userError.refetch()} />}
          {users.some((u) => u.isPending) ? <SkeletonRows rows={4} /> : (
            <DataTable<UserRow>
              rows={userRows}
              csvName={`user-${id}.csv`}
              empty="Belum ada user."
              emptyIcon={Users}
              columns={[
                { id: 'display', header: 'User', accessorFn: (x) => x.display },
                { id: 'factory', header: 'Pabrik', accessorFn: (x) => x.factoryName },
                { id: 'kind', header: 'Jenis', accessorFn: (x) => (x.kind === 'member' ? 'Anggota' : 'Operator') },
                { id: 'role', header: 'Peran', accessorFn: (x) => x.role },
                { id: 'status', header: 'Status', accessorFn: (x) => (x.isActive ? 'Aktif' : 'Nonaktif'),
                  cell: (c) => <Badge tone={c.row.original.isActive ? 'ok' : 'neutral'}>{c.getValue<string>()}</Badge> },
                { id: 'lastActivity', header: 'Aktivitas terakhir', accessorFn: (x) => x.lastActivityAt, cell: (c) => fmtDate(c.getValue<string | null>()) },
                { id: 'mismatch', header: 'Catatan', accessorFn: (x) => (x.mismatch ? 'Akses review tidak sinkron' : ''),
                  cell: (c) => (c.row.original.mismatch ? <Badge tone="warn">{c.getValue<string>()}</Badge> : null) },
                ...(canUsers ? [{
                  id: 'actions', header: 'Aksi', accessorFn: (x: UserRow) => x.id, enableSorting: false,
                  cell: (c: { row: { original: UserRow } }) => {
                    const x = c.row.original;
                    if (x.kind !== 'member') return null; // operators are managed via operator_contacts
                    const base = `/platform/factories/${x.factoryId}/members/${x.id}`;
                    return <Button size="sm" variant="ghost" onClick={() => open({
                      title: `${x.isActive ? 'Nonaktifkan' : 'Aktifkan'} anggota ${x.display}`,
                      confirmLabel: x.isActive ? 'Nonaktifkan' : 'Aktifkan',
                      reasonRequired: x.isActive,
                      successMessage: `Anggota ${x.isActive ? 'dinonaktifkan' : 'diaktifkan'}.`,
                      run: async (_v, reason, key) => { await post(`${base}/${x.isActive ? 'deactivate' : 'activate'}`, { reason }, key); },
                    })}>{x.isActive ? 'Nonaktifkan' : 'Aktifkan'}</Button>;
                  },
                }] : []),
              ]}
            />
          )}
        </section>

        <Card title="Aktivitas"
          actions={<CsvButton label="Ekspor CSV aktivitas" name={`audit-${id}.csv`} rows={audit.data?.items ?? []} columns={AUDIT_CSV} />}>
          {audit.isPending ? <SkeletonRows rows={4} /> : audit.isError ? <ErrorState error={audit.error} onRetry={() => void audit.refetch()} />
            : audit.data.items.length === 0 ? <EmptyState icon={History} title="Belum ada entri audit." /> : (
              <ol className="op-feed">
                {audit.data.items.map((a) => (
                  <li key={a.id}>
                    <span className="op-dot" aria-hidden />
                    <span><code>{a.action}</code> · {a.actorEmail ?? '—'}{a.reason ? ` · ${a.reason}` : ''}</span>
                    <small title={fmtDate(a.createdAt)}>{fmtAgo(a.createdAt)}</small>
                  </li>
                ))}
              </ol>
            )}
        </Card>
      </div>
      {action && (
        <ActionDialog {...action} successMessage={notice ?? action.successMessage} onClose={() => setAction(null)} onSubmit={action.run} />
      )}
    </div>
  );
}
