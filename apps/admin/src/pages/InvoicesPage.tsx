import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { apiErrorMessage, platformGet, platformSend } from '../api/client';
import type { Invoice, Page, Tenant } from '../api/types';
import { ActionDialog, type DialogAction } from '../components/ActionDialog';
import { DataTable } from '../components/DataTable';
import { fmtDate, fmtMonth, fmtRupiah } from '../lib/format';

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
const currentMonth = () => today().slice(0, 7);
const STATUS: Record<Invoice['status'], string> = { DRAFT: 'Draf', ISSUED: 'Terbit', PAID: 'Lunas', VOID: 'Batal' };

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
  const update = (i: Invoice, patch: Record<string, unknown>, title: string, confirmLabel: string, fields: DialogAction['fields'] = [],
    pick: (v: Record<string, string>) => Record<string, unknown> = () => ({})): DialogAction => ({
    title: `${title} ${i.number}`, confirmLabel, reasonRequired: false, fields,
    run: async (v, reason, key) => {
      await platformSend('PUT', `/platform/invoices/${i.id}`, token, { ...patch, ...pick(v), reason }, { idempotencyKey: key });
      await Promise.all([qc.invalidateQueries({ queryKey: ['invoices'] }), qc.invalidateQueries({ queryKey: ['audit'] })]);
    },
  });
  const actions = (i: Invoice) => <>
    {i.status === 'DRAFT' && <button onClick={() => setAction(update(i, { status: 'ISSUED' }, 'Terbitkan', 'Terbitkan'))}>Terbitkan</button>}{' '}
    {i.status === 'DRAFT' && <button onClick={() => setAction(update(i, {}, 'Ubah jumlah', 'Simpan',
      [{ name: 'amount', label: 'Jumlah (Rp)', initial: i.amount }], (v) => ({ amount: v.amount.trim().replace(',', '.') })))}>Ubah jumlah</button>}{' '}
    {i.status === 'ISSUED' && <button onClick={() => setAction(update(i, { status: 'PAID' }, 'Tandai lunas', 'Tandai lunas',
      [{ name: 'paidAt', label: 'Tanggal bayar', initial: today() }], (v) => ({ paidAt: v.paidAt })))}>Tandai lunas</button>}{' '}
    {(i.status === 'DRAFT' || i.status === 'ISSUED') && <button onClick={() => setAction(update(i, { status: 'VOID' }, 'Batalkan', 'Batalkan'))}>Batalkan</button>}
  </>;
  return (
    <div>
      <h2>Tagihan</h2>
      <p className="muted">Tagihan dicatat manual, tanpa payment gateway. Buat tagihan dari halaman Kuota.</p>
      <label>Bulan <input type="month" value={month} min="2024-01" onChange={(e) => setMonth(e.target.value)} /></label>{' '}
      <label>Tenant{' '}
        <select value={tenantId} onChange={(e) => setTenantId(e.target.value)}>
          <option value="">Semua tenant</option>
          {tenants.data?.items.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </label>
      {tenants.isError && <p role="alert">{apiErrorMessage(tenants.error)}</p>}
      {q.isPending ? <p>Memuat…</p> : q.isError ? <p role="alert">{apiErrorMessage(q.error)}</p> : (
        <DataTable<Invoice>
          rows={q.data.items}
          csvName={`tagihan-${month || 'semua'}.csv`}
          empty="Belum ada tagihan."
          columns={[
            { id: 'number', header: 'Nomor', accessorFn: (i) => i.number },
            { id: 'period', header: 'Periode', accessorFn: (i) => i.period.slice(0, 7), cell: (c) => fmtMonth(c.getValue<string>()) },
            { id: 'tenant', header: 'Tenant', accessorFn: (i) => i.tenantName },
            { id: 'factory', header: 'Pabrik', accessorFn: (i) => i.factoryName },
            { id: 'amount', header: 'Jumlah', accessorFn: (i) => i.amount, cell: (c) => fmtRupiah(c.row.original.amount) },
            { id: 'status', header: 'Status', accessorFn: (i) => STATUS[i.status] },
            { id: 'paidAt', header: 'Dibayar', accessorFn: (i) => i.paidAt, cell: (c) => fmtDate(c.row.original.paidAt) },
            { id: 'actions', header: 'Aksi', accessorFn: (i) => i.id, enableSorting: false, cell: (c) => actions(c.row.original) },
          ]}
        />
      )}
      {action && <ActionDialog {...action} onClose={() => setAction(null)} onSubmit={action.run} />}
    </div>
  );
}
