import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { apiErrorMessage, platformGet, platformSend } from '../api/client';
import type { Plan, QuotaItem } from '../api/types';
import { ActionDialog, type DialogAction } from '../components/ActionDialog';
import { DataTable } from '../components/DataTable';
import { fmtMonth, fmtNumber } from '../lib/format';
import { useRouteQuery } from '../routes';
import { currentMonth, initialMonth } from '../lib/month';

const LEVEL = { WARNING: 'Hampir habis', EXCEEDED: 'Terlampaui' } as const;
const used = (u: { used: number; quota: number | null }) => (u.quota === null ? fmtNumber(u.used) : `${fmtNumber(u.used)} / ${fmtNumber(u.quota)}`);
// Cents-safe: amounts are 2-decimal strings.
const cents = (v: string) => Math.round(Number(v) * 100);
const initialAmount = (q: QuotaItem, p: Plan) => ((cents(p.monthlyPrice) + q.overageNotes * cents(p.overageNotePrice)) / 100).toFixed(2);

export function QuotaPage({ token }: { token: string }) {
  const query = useRouteQuery();
  const qc = useQueryClient();
  const [month, setMonth] = useState(() => initialMonth(query));
  const [action, setAction] = useState<DialogAction | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const quota = useQuery({
    queryKey: ['quota', month, token],
    queryFn: () => platformGet<{ month: string; items: QuotaItem[] }>('/platform/quota', token, { month: month || undefined }),
    retry: false,
  });
  const plans = useQuery({
    queryKey: ['plans', token],
    queryFn: () => platformGet<{ items: Plan[] }>('/platform/plans', token),
    retry: false,
  });
  const billing = (q: QuotaItem): DialogAction | null => {
    const plan = plans.data?.items.find((p) => p.id === q.plan?.id);
    if (!plan) return null;
    return {
      title: `Buat tagihan ${q.factoryName} · ${fmtMonth(month || currentMonth())}`, confirmLabel: 'Buat tagihan', reasonRequired: false,
      fields: [{ name: 'amount', label: 'Jumlah (Rp)', initial: initialAmount(q, plan) }, { name: 'note', label: 'Catatan (opsional)' }],
      run: async (v, reason, key) => {
        setNotice(null);
        const r = await platformSend<{ invoiceId: string; number: string }>('POST', '/platform/invoices', token,
          { factoryId: q.factoryId, period: month || currentMonth(), amount: v.amount.trim().replace(',', '.'), note: v.note.trim() || undefined, reason },
          { idempotencyKey: key });
        await Promise.all([qc.invalidateQueries({ queryKey: ['invoices'] }), qc.invalidateQueries({ queryKey: ['audit'] })]);
        setNotice(`Tagihan ${r.number} dibuat sebagai draf.`);
      },
    };
  };
  return (
    <div>
      <h2>Kuota</h2>
      <label>Bulan <input type="month" value={month} min="2024-01" max={currentMonth()} onChange={(e) => setMonth(e.target.value)} /></label>
      <p className="muted">Pabrik tanpa langganan berjalan tidak punya batas. Jumlah nota dapat tertinggal sekitar 10 menit.</p>
      {notice && <p role="status">{notice}</p>}
      {plans.isError && <p role="alert">{apiErrorMessage(plans.error)}</p>}
      {quota.isPending ? <p>Memuat…</p> : quota.isError ? <p role="alert">{apiErrorMessage(quota.error)}</p> : (
        <DataTable<QuotaItem>
          rows={quota.data.items}
          csvName={`kuota-${quota.data.month}.csv`}
          empty="Belum ada pabrik aktif."
          columns={[
            { id: 'tenant', header: 'Tenant', accessorFn: (q) => q.tenantName },
            { id: 'factory', header: 'Pabrik', accessorFn: (q) => q.factoryName },
            { id: 'plan', header: 'Paket', accessorFn: (q) => (q.plan ? `${q.plan.name} (${q.status ?? ''})` : 'Tanpa paket') },
            { id: 'notes', header: 'Nota', accessorFn: (q) => used(q.notes) },
            { id: 'ai', header: 'Laporan AI', accessorFn: (q) => used(q.aiReports) },
            { id: 'overage', header: 'Overage (nota)', accessorFn: (q) => q.overageNotes, cell: (c) => fmtNumber(c.getValue<number>()) },
            { id: 'level', header: 'Level', accessorFn: (q) => (q.level ? LEVEL[q.level] : '') },
            { id: 'actions', header: 'Aksi', accessorFn: (q) => q.factoryId, enableSorting: false,
              cell: (c) => {
                const a = billing(c.row.original);
                return a ? <button onClick={() => setAction(a)}>Buat tagihan</button> : null;
              } },
          ]}
        />
      )}
      {action && <ActionDialog {...action} onClose={() => setAction(null)} onSubmit={action.run} />}
    </div>
  );
}
