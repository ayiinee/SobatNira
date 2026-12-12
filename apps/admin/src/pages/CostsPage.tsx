import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { apiErrorMessage, platformGet, platformSend } from '../api/client';
import type { CostRate, Costs, Page, Tenant } from '../api/types';
import { DataTable } from '../components/DataTable';
import { fmtDate, fmtMonth, fmtNumber, fmtRupiah, fmtUnitRupiah, normalizeDecimal } from '../lib/format';
import { useRouteQuery } from '../routes';
import { currentMonth, initialMonth } from '../lib/month';

const KINDS: [kind: string, label: string][] = [
  ['PHOTO', 'Foto'], ['OCR_PAGE', 'Halaman OCR'], ['GEMINI_CALL', 'Panggilan Gemini'],
  ['GEMINI_TOKENS', 'Token Gemini'], ['WHATSAPP_MESSAGE', 'Pesan WhatsApp'], ['STORAGE_GB_DAY', 'Storage (GB-hari)'],
];
const label = (kind: string) => KINDS.find(([k]) => k === kind)?.[1] ?? kind;
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });

export function CostsPage({ token }: { token: string }) {
  const query = useRouteQuery();
  const [month, setMonth] = useState(() => initialMonth(query));
  const [tenantId, setTenantId] = useState('');
  const tenants = useQuery({
    queryKey: ['costs-tenants', token],
    queryFn: () => platformGet<Page<Tenant>>('/platform/tenants', token, { limit: '50' }),
    retry: false,
  });
  const q = useQuery({
    queryKey: ['costs', month, tenantId, token],
    queryFn: () => platformGet<Costs>('/platform/costs', token, { month: month || undefined, tenantId }),
    retry: false,
  });
  return (
    <div>
      <h2>Biaya</h2>
      <label>Bulan <input type="month" value={month} min="2024-01" max={currentMonth()} onChange={(e) => setMonth(e.target.value)} /></label>{' '}
      <label>Tenant{' '}
        <select value={tenantId} onChange={(e) => setTenantId(e.target.value)}>
          <option value="">Semua tenant</option>
          {tenants.data?.items.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </label>
      {tenants.isError && <p role="alert">{apiErrorMessage(tenants.error)}</p>}
      {q.isPending ? <p>Memuat…</p> : q.isError ? <p role="alert">{apiErrorMessage(q.error)}</p> : <Body data={q.data} />}
      <Rates token={token} />
    </div>
  );
}

function Body({ data }: { data: Costs }) {
  const { totals } = data;
  return (
    <>
      <p>
        <strong>Biaya variabel:</strong> {fmtRupiah(totals.variableCost)} · <strong>Nota disahkan:</strong> {fmtNumber(totals.approvedNotes)} ·{' '}
        <strong>Biaya per nota:</strong> {fmtRupiah(totals.costPerNote)}
      </p>
      {totals.missingRates.length > 0 && (
        <p role="alert">Tarif belum diisi: {totals.missingRates.map(label).join(', ')}. Biaya total belum lengkap.</p>
      )}
      <h3>Biaya per pabrik · {fmtMonth(data.month)}</h3>
      <DataTable<Costs['items'][number]>
        rows={data.items}
        csvName={`biaya-${data.month}.csv`}
        empty="Belum ada pemakaian pada bulan ini."
        columns={[
          { id: 'tenant', header: 'Tenant', accessorFn: (r) => r.tenantName },
          { id: 'factory', header: 'Pabrik', accessorFn: (r) => r.factoryName },
          { id: 'notes', header: 'Nota disahkan', accessorFn: (r) => r.approvedNotes, cell: (c) => fmtNumber(c.getValue() as number) },
          { id: 'cost', header: 'Biaya variabel', accessorFn: (r) => r.variableCost ?? '', cell: (c) => fmtRupiah(c.row.original.variableCost) },
          { id: 'perNote', header: 'Biaya per nota', accessorFn: (r) => r.costPerNote ?? '', cell: (c) => fmtRupiah(c.row.original.costPerNote) },
        ]}
      />
    </>
  );
}

function Rates({ token }: { token: string }) {
  const qc = useQueryClient();
  const [kind, setKind] = useState(KINDS[0][0]);
  const [unitCost, setUnitCost] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(today);
  const [reason, setReason] = useState('');
  const rates = useQuery({
    queryKey: ['cost-rates', token],
    queryFn: () => platformGet<{ items: CostRate[] }>('/platform/cost-rates', token),
    retry: false,
  });
  const save = useMutation({
    mutationFn: () => platformSend('PUT', '/platform/cost-rates', token, { kind, unitCost: normalizeDecimal(unitCost), effectiveFrom, reason }),
    onSuccess: async () => {
      setUnitCost(''); setReason('');
      await Promise.all([qc.invalidateQueries({ queryKey: ['cost-rates'] }), qc.invalidateQueries({ queryKey: ['costs'] })]);
    },
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (window.confirm(`Simpan tarif ${label(kind)} Rp ${normalizeDecimal(unitCost)} per unit, berlaku ${effectiveFrom}? Tarif tidak dapat diubah, hanya ditambah baris baru.`)) save.mutate();
  };
  return (
    <section>
      <h3>Tarif</h3>
      {rates.isError && <p role="alert">{apiErrorMessage(rates.error)}</p>}
      <DataTable<CostRate>
        rows={rates.data?.items ?? []}
        csvName="tarif-biaya.csv"
        empty="Belum ada tarif."
        columns={[
          { id: 'kind', header: 'Jenis', accessorFn: (r) => label(r.kind) },
          { id: 'unit', header: 'Tarif per unit', accessorFn: (r) => r.unitCost, cell: (c) => fmtUnitRupiah(c.row.original.unitCost) },
          { id: 'from', header: 'Berlaku sejak', accessorFn: (r) => r.effectiveFrom },
          { id: 'by', header: 'Dibuat', accessorFn: (r) => r.createdAt, cell: (c) => fmtDate(c.row.original.createdAt) },
          { id: 'current', header: 'Status', accessorFn: (r) => (r.current ? 'Berlaku' : '') },
        ]}
      />
      <h4>Tambah tarif</h4>
      <form onSubmit={submit}>
        <label>Jenis{' '}
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            {KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>{' '}
        <label>Tarif per unit (Rp) <input inputMode="decimal" required value={unitCost} onChange={(e) => setUnitCost(e.target.value)} /></label>{' '}
        <label>Tanggal berlaku <input type="date" required value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} /></label>{' '}
        <label>Alasan <input required value={reason} onChange={(e) => setReason(e.target.value)} /></label>{' '}
        <button type="submit" disabled={save.isPending}>Simpan tarif</button>
        {save.isError && <p role="alert">{apiErrorMessage(save.error)}</p>}
        {save.isSuccess && <p>Tarif tersimpan.</p>}
      </form>
    </section>
  );
}
