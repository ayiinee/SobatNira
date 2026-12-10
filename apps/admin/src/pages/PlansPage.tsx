import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { apiErrorMessage, platformGet, platformSend } from '../api/client';
import type { Plan } from '../api/types';
import { ActionDialog, type DialogAction, type DialogField } from '../components/ActionDialog';
import { DataTable } from '../components/DataTable';
import { fmtNumber, fmtRupiah, normalizeDecimal } from '../lib/format';

const fields = (p?: Plan): DialogField[] => [
  { name: 'code', label: 'Kode (huruf besar, angka, _)', initial: p?.code },
  { name: 'name', label: 'Nama paket', initial: p?.name },
  { name: 'noteQuota', label: 'Kuota nota per bulan', initial: p && String(p.noteQuota) },
  { name: 'aiReportQuota', label: 'Kuota laporan AI per bulan', initial: p && String(p.aiReportQuota) },
  { name: 'monthlyPrice', label: 'Harga bulanan (Rp)', initial: p?.monthlyPrice },
  { name: 'overageNotePrice', label: 'Harga nota lebih (Rp)', initial: p?.overageNotePrice },
];

const body = (v: Record<string, string>, reason: string) => ({
  code: v.code.trim().toUpperCase(), name: v.name.trim(), noteQuota: v.noteQuota.trim(), aiReportQuota: v.aiReportQuota.trim(),
  monthlyPrice: normalizeDecimal(v.monthlyPrice), overageNotePrice: normalizeDecimal(v.overageNotePrice), reason,
});

export function PlansPage({ token }: { token: string }) {
  const qc = useQueryClient();
  const [action, setAction] = useState<DialogAction | null>(null);
  const plans = useQuery({
    queryKey: ['plans', token],
    queryFn: () => platformGet<{ items: Plan[] }>('/platform/plans', token),
    retry: false,
  });
  const send = async (method: 'POST' | 'PUT', path: string, payload: unknown, key: string) => {
    await platformSend<Plan>(method, path, token, payload, { idempotencyKey: key });
    await Promise.all([qc.invalidateQueries({ queryKey: ['plans'] }), qc.invalidateQueries({ queryKey: ['quota'] }),
      qc.invalidateQueries({ queryKey: ['audit'] })]);
  };
  const create: DialogAction = {
    title: 'Paket baru', confirmLabel: 'Buat paket', reasonRequired: false, fields: fields(),
    run: (v, reason, key) => send('POST', '/platform/plans', body(v, reason), key),
  };
  const edit = (p: Plan): DialogAction => ({
    title: `Ubah paket ${p.code}`, confirmLabel: 'Simpan', reasonRequired: false, fields: fields(p),
    run: (v, reason, key) => send('PUT', `/platform/plans/${p.id}`, { ...body(v, reason), isActive: p.isActive }, key),
  });
  const toggle = (p: Plan): DialogAction => ({
    title: `${p.isActive ? 'Nonaktifkan' : 'Aktifkan'} paket ${p.code}`, confirmLabel: p.isActive ? 'Nonaktifkan' : 'Aktifkan', reasonRequired: false,
    run: (_v, reason, key) => send('PUT', `/platform/plans/${p.id}`, {
      code: p.code, name: p.name, noteQuota: p.noteQuota, aiReportQuota: p.aiReportQuota,
      monthlyPrice: p.monthlyPrice, overageNotePrice: p.overageNotePrice, isActive: !p.isActive, reason,
    }, key),
  });
  return (
    <div>
      <h2>Paket</h2>
      <p><button onClick={() => setAction(create)}>Paket baru</button></p>
      {plans.isPending ? <p>Memuat…</p> : plans.isError ? <p role="alert">{apiErrorMessage(plans.error)}</p> : (
        <DataTable<Plan>
          rows={plans.data.items}
          csvName="paket.csv"
          empty="Belum ada paket."
          columns={[
            { id: 'code', header: 'Kode', accessorFn: (p) => p.code },
            { id: 'name', header: 'Nama', accessorFn: (p) => p.name },
            { id: 'noteQuota', header: 'Kuota nota', accessorFn: (p) => p.noteQuota, cell: (c) => fmtNumber(c.getValue<number>()) },
            { id: 'aiReportQuota', header: 'Kuota laporan AI', accessorFn: (p) => p.aiReportQuota, cell: (c) => fmtNumber(c.getValue<number>()) },
            { id: 'monthlyPrice', header: 'Harga bulanan', accessorFn: (p) => p.monthlyPrice, cell: (c) => fmtRupiah(c.row.original.monthlyPrice) },
            { id: 'overage', header: 'Harga nota lebih', accessorFn: (p) => p.overageNotePrice, cell: (c) => fmtRupiah(c.row.original.overageNotePrice) },
            { id: 'status', header: 'Status', accessorFn: (p) => (p.isActive ? 'Aktif' : 'Nonaktif') },
            { id: 'actions', header: 'Aksi', accessorFn: (p) => p.id, enableSorting: false,
              cell: (c) => <>
                <button onClick={() => setAction(edit(c.row.original))}>Ubah</button>{' '}
                <button onClick={() => setAction(toggle(c.row.original))}>{c.row.original.isActive ? 'Nonaktifkan' : 'Aktifkan'}</button>
              </> },
          ]}
        />
      )}
      {action && <ActionDialog {...action} fields={action.fields} onClose={() => setAction(null)} onSubmit={action.run} />}
    </div>
  );
}
