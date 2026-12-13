import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Receipt } from 'lucide-react';
import { platformGet, platformSend } from '../api/client';
import type { Invoice, Page, Tenant } from '../api/types';
import { ActionDialog, type DialogAction } from '../components/ActionDialog';
import { DataTable } from '../components/DataTable';
import { fmtDate, fmtMonth, fmtRupiah } from '../lib/format';
import { currentMonth } from '../lib/month';
import { Badge, Button, ErrorState, PageHeader, SkeletonRows } from '../ui';
import './ops.css';

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
const STATUS: Record<Invoice['status'], string> = { DRAFT: 'Draf', ISSUED: 'Terbit', PAID: 'Lunas', VOID: 'Batal' };
const TONE = { DRAFT: 'neutral', ISSUED: 'neutral', PAID: 'ok', VOID: 'neutral' } as const;
// shortcut: no due date in the API yet, so "telat" = issued and still unpaid 30 days later; switch to a due date once invoices carry one.
export const isLate = (i: Invoice, now = Date.now()) => i.status === 'ISSUED' && !!i.issuedAt && now - Date.parse(i.issuedAt) > 30 * 86_400_000;

export function InvoicesPage({ token }: { token: string }) {
  const qc = useQueryClient();
  const [month, setMonth] = useState(currentMonth);
  const [tenantId, setTenantId] = useState('');
  const [action, setAction] = useState<DialogAction | null>(null);
  const tenants = useQuery({
    queryKey: ['costs-tenants', token],
    queryFn: () => platformGet<Page<Tenant>>('/platform/tenants', token, { limit: '50' }),
    retry: false,
  });
  const q = useQuery({
    queryKey: ['invoices', month, tenantId, token],
    queryFn: () => platformGet<{ items: Invoice[] }>('/platform/invoices', token, { month: month || undefined, tenantId }),
    retry: false,
  });
  const update = (i: Invoice, patch: Record<string, unknown>, title: string, confirmLabel: string, successMessage: string, fields: DialogAction['fields'] = [],
    pick: (v: Record<string, string>) => Record<string, unknown> = () => ({})): DialogAction => ({
    title: `${title} ${i.number}`, confirmLabel, reasonRequired: false, successMessage, fields,
    run: async (v, reason, key) => {
      await platformSend('PUT', `/platform/invoices/${i.id}`, token, { ...patch, ...pick(v), reason }, { idempotencyKey: key });
      await Promise.all([qc.invalidateQueries({ queryKey: ['invoices'] }), qc.invalidateQueries({ queryKey: ['audit'] })]);
    },
  });
  const btn = (label: string, a: DialogAction) => <Button size="sm" variant="ghost" onClick={() => setAction(a)}>{label}</Button>;
  const actions = (i: Invoice) => <div className="op-acts">
    {i.status === 'DRAFT' && btn('Terbitkan', update(i, { status: 'ISSUED' }, 'Terbitkan', 'Terbitkan', 'Tagihan diterbitkan.'))}
    {i.status === 'DRAFT' && btn('Ubah jumlah', update(i, {}, 'Ubah jumlah', 'Simpan jumlah', 'Jumlah disimpan.',
      [{ name: 'amount', label: 'Jumlah (Rp)', initial: i.amount }], (v) => ({ amount: v.amount.trim().replace(',', '.') })))}
    {i.status === 'ISSUED' && btn('Tandai lunas', update(i, { status: 'PAID' }, 'Tandai lunas', 'Tandai lunas', 'Tagihan ditandai lunas.',
      [{ name: 'paidAt', label: 'Tanggal bayar', initial: today() }], (v) => ({ paidAt: v.paidAt })))}
    {(i.status === 'DRAFT' || i.status === 'ISSUED') && btn('Batalkan', update(i, { status: 'VOID' }, 'Batalkan', 'Batalkan', 'Tagihan dibatalkan.'))}
  </div>;
  return (
    <div>
      <PageHeader title="Tagihan" subtitle="Tagihan dicatat manual, tanpa payment gateway. Buat tagihan dari halaman Kuota." actions={(
        <div className="an-controls">
          <label>Tenant
            <select value={tenantId} onChange={(e) => setTenantId(e.target.value)}>
              <option value="">Semua tenant</option>
              {tenants.data?.items.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <label>Bulan <input type="month" value={month} min="2024-01" onChange={(e) => setMonth(e.target.value)} /></label>
        </div>
      )} />
      <div className="an">
        {tenants.isError && <ErrorState error={tenants.error} onRetry={() => void tenants.refetch()} />}
        {q.isPending ? <SkeletonRows rows={5} /> : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : (
          <DataTable<Invoice>
            rows={q.data.items}
            csvName={`tagihan-${month || 'semua'}.csv`}
            empty="Belum ada tagihan."
            emptyIcon={Receipt}
            columns={[
              { id: 'number', header: 'Nomor', accessorFn: (i) => i.number, cell: (c) => <span className="op-nowrap">{c.getValue<string>()}</span> },
              { id: 'period', header: 'Periode', accessorFn: (i) => i.period.slice(0, 7), cell: (c) => fmtMonth(c.getValue<string>()) },
              { id: 'tenant', header: 'Tenant', accessorFn: (i) => i.tenantName },
              { id: 'factory', header: 'Pabrik', accessorFn: (i) => i.factoryName },
              { id: 'amount', header: 'Jumlah', accessorFn: (i) => i.amount, cell: (c) => fmtRupiah(c.row.original.amount) },
              { id: 'status', header: 'Status', accessorFn: (i) => (isLate(i) ? `${STATUS[i.status]}, telat` : STATUS[i.status]),
                cell: (c) => { const i = c.row.original; return isLate(i) ? <Badge tone="warn">Telat</Badge> : <Badge tone={TONE[i.status]}>{STATUS[i.status]}</Badge>; } },
              { id: 'paidAt', header: 'Dibayar', accessorFn: (i) => i.paidAt, cell: (c) => fmtDate(c.row.original.paidAt) },
              { id: 'actions', header: 'Aksi', accessorFn: (i) => i.id, enableSorting: false, cell: (c) => actions(c.row.original) },
            ]}
          />
        )}
      </div>
      {action && <ActionDialog {...action} onClose={() => setAction(null)} onSubmit={action.run} />}
    </div>
  );
}
