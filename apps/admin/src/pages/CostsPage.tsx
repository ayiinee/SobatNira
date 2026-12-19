import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { apiErrorMessage, platformGet, platformSend } from '../api/client';
import type { CostRate, Costs, Page, Tenant } from '../api/types';
import { DataTable } from '../components/DataTable';
import { fmtDate, fmtMonth, fmtNumber, fmtRupiah, fmtUnitRupiah, normalizeDecimal } from '../lib/format';
import { currentMonth, initialMonth } from '../lib/month';
import { useRouteQuery } from '../routes';
import { Badge, Button, Card, ErrorState, PageHeader, SelectField, Stat, TextField, required, useToast, validate } from '../ui';
import type { Rule } from '../ui';
import { cols, num, PageSkeleton, QueryBody, Section } from './analytics';
import './ops.css';

const KINDS: [kind: string, label: string][] = [
  ['PHOTO', 'Foto'], ['OCR_PAGE', 'Halaman OCR'], ['GEMINI_CALL', 'Panggilan Gemini'],
  ['GEMINI_TOKENS', 'Token Gemini'], ['WHATSAPP_MESSAGE', 'Pesan WhatsApp'], ['STORAGE_GB_DAY', 'Storage (GB-hari)'],
];
export const kindLabel = (kind: string) => KINDS.find(([k]) => k === kind)?.[1] ?? kind;
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
const rupiah = (n: number) => fmtRupiah(String(n));

const nonNegative: Rule = (v) => {
  const n = Number(normalizeDecimal(v));
  return v.trim() && !(Number.isFinite(n) && n >= 0) ? 'Harus angka ≥ 0' : null;
};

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
      <PageHeader title="Biaya" subtitle="Biaya variabel layanan per pabrik dan tarif per unit." actions={(
        <div className="an-controls">
          <label>Tenant
            <select value={tenantId} onChange={(e) => setTenantId(e.target.value)}>
              <option value="">Semua tenant</option>
              {tenants.data?.items.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <label>Bulan <input type="month" value={month} min="2024-01" max={currentMonth()} onChange={(e) => setMonth(e.target.value)} /></label>
        </div>
      )} />
      <div className="an">
        {tenants.isError && <ErrorState error={tenants.error} onRetry={() => void tenants.refetch()} />}
        <QueryBody q={q} skeleton={<PageSkeleton stats={3} hero />}>{(d) => <Body data={d} />}</QueryBody>
        <Rates token={token} />
      </div>
    </div>
  );
}

function Body({ data }: { data: Costs }) {
  const { totals } = data;
  const missing = totals.missingRates.length > 0;
  return (
    <div className="an">
      <div className="an-stats an-stats-hero" style={cols(3)}>
        <Stat tone="hero" label={`Biaya variabel ${fmtMonth(data.month)}`} value={num(totals.variableCost)} format={rupiah}
          note={missing ? 'Biaya total belum lengkap.' : undefined} />
        <Stat label="Nota disahkan" value={totals.approvedNotes} format={fmtNumber} />
        <Stat label="Biaya per nota" value={num(totals.costPerNote)} format={rupiah}
          note={missing ? <Badge tone="warn">Tarif belum diisi: {totals.missingRates.map(kindLabel).join(', ')}</Badge> : undefined} />
      </div>
      <Section title={`Biaya per pabrik · ${fmtMonth(data.month)}`}>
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
      </Section>
    </div>
  );
}

const RULES = { unitCost: [required(), nonNegative], effectiveFrom: [required()], reason: [required()] };

function Rates({ token }: { token: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [kind, setKind] = useState(KINDS[0][0]);
  const [unitCost, setUnitCost] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(today);
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const rates = useQuery({
    queryKey: ['cost-rates', token],
    queryFn: () => platformGet<{ items: CostRate[] }>('/platform/cost-rates', token),
    retry: false,
  });
  const save = useMutation({
    mutationFn: () => platformSend('PUT', '/platform/cost-rates', token, { kind, unitCost: normalizeDecimal(unitCost), effectiveFrom, reason }),
    onSuccess: async () => {
      setUnitCost(''); setReason(''); setShowErrors(false);
      toast.success('Tarif disimpan');
      await Promise.all([qc.invalidateQueries({ queryKey: ['cost-rates'] }), qc.invalidateQueries({ queryKey: ['costs'] })]);
    },
    onError: (e) => toast.error(apiErrorMessage(e)),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const values = { unitCost, effectiveFrom, reason };
    if ((Object.keys(RULES) as (keyof typeof RULES)[]).some((k) => validate(values[k], RULES[k]))) { setShowErrors(true); return; }
    if (window.confirm(`Simpan tarif ${kindLabel(kind)} Rp ${normalizeDecimal(unitCost)} per unit, berlaku ${effectiveFrom}? Tarif tidak dapat diubah, hanya ditambah baris baru.`)) save.mutate();
  };
  return (
    <>
      <Section title="Tarif">
        {rates.isError ? <ErrorState error={rates.error} onRetry={() => void rates.refetch()} /> : (
          <DataTable<CostRate>
            rows={rates.data?.items ?? []}
            csvName="tarif-biaya.csv"
            empty="Belum ada tarif."
            columns={[
              { id: 'kind', header: 'Jenis', accessorFn: (r) => kindLabel(r.kind) },
              { id: 'unit', header: 'Tarif per unit', accessorFn: (r) => r.unitCost, cell: (c) => fmtUnitRupiah(c.row.original.unitCost) },
              { id: 'from', header: 'Berlaku sejak', accessorFn: (r) => r.effectiveFrom },
              { id: 'by', header: 'Dibuat', accessorFn: (r) => r.createdAt, cell: (c) => fmtDate(c.row.original.createdAt) },
              { id: 'current', header: 'Status', accessorFn: (r) => (r.current ? 'Berlaku' : ''), cell: (c) => (c.row.original.current ? <Badge tone="ok">Berlaku</Badge> : null) },
            ]}
          />
        )}
      </Section>
      <Card title="Tambah tarif">
        <form className="an-form" onSubmit={submit} noValidate>
          <SelectField label="Jenis" value={kind} onChange={setKind}>
            {KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </SelectField>
          <TextField label="Tarif per unit (Rp)" inputMode="decimal" value={unitCost} onChange={setUnitCost} rules={RULES.unitCost} showErrors={showErrors} />
          <TextField label="Tanggal berlaku" type="date" value={effectiveFrom} onChange={setEffectiveFrom} rules={RULES.effectiveFrom} showErrors={showErrors} />
          <TextField label="Alasan" value={reason} onChange={setReason} rules={RULES.reason} showErrors={showErrors} />
          {save.isError && <p className="op-error" role="alert">{apiErrorMessage(save.error)}</p>}
          <Button type="submit" loading={save.isPending}>Simpan tarif</Button>
        </form>
      </Card>
    </>
  );
}
