import { useQuery } from '@tanstack/react-query';
import { LineChart } from 'lucide-react';
import { useMemo, useState } from 'react';
import { platformGet } from '../api/client';
import type { Revenue, RevenueMonth, RevenueTenant } from '../api/types';
import { DataTable } from '../components/DataTable';
import { useChart } from '../lib/chart-theme';
import { fmtMonth, fmtNumber, fmtRupiah } from '../lib/format';
import { currentMonth, minFromMonth, shiftMonth } from '../lib/month';
import { useRouteQuery } from '../routes';
import { Card, EmptyState, PageHeader, Stat } from '../ui';
import { cols, num, PageSkeleton, QueryBody, Section } from './analytics';
import { DEFINITIONS, formatRatio, SMALL_SAMPLE_NOTE } from './revenue-definitions';

const MONTH = /^\d{4}-\d{2}$/;

function MrrChart({ months }: { months: RevenueMonth[] }) {
  const option = useMemo(() => ({
    tooltip: { trigger: 'axis' as const, valueFormatter: (v: unknown) => fmtRupiah(String(v)) },
    xAxis: { type: 'category' as const, data: months.map((m) => fmtMonth(m.month)) },
    yAxis: { type: 'value' as const, axisLabel: { formatter: (v: number) => `${fmtNumber(v / 1e6)} jt` } },
    series: [{ name: 'MRR', type: 'line' as const, smooth: true, symbolSize: 6, data: months.map((m) => Number(m.mrr)), areaStyle: { opacity: 0.08 } }],
  }), [months]);
  const el = useChart<HTMLDivElement>(option);
  return <div ref={el} className="an-chart" role="img" aria-label="MRR per bulan" />;
}

export function RevenuePage({ token }: { token: string }) {
  const query = useRouteQuery();
  const [from, setFrom] = useState(() => (MONTH.test(query.from ?? '') ? query.from : shiftMonth(currentMonth(), -11)));
  const [to, setTo] = useState(() => (MONTH.test(query.to ?? '') ? query.to : currentMonth()));
  const q = useQuery({
    queryKey: ['revenue', from, to, token],
    queryFn: () => platformGet<Revenue>('/platform/metrics/revenue', token, { from, to }),
    retry: false,
  });
  return (
    <div>
      <PageHeader title="Pendapatan" subtitle={SMALL_SAMPLE_NOTE} actions={(
        <div className="an-controls">
          <label>Dari <input type="month" value={from} min={minFromMonth(to)} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
          <label>Sampai <input type="month" value={to} min={from} max={currentMonth()} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
        </div>
      )} />
      <QueryBody q={q} skeleton={<PageSkeleton stats={4} hero chart />}>{(d) => <Body data={d} />}</QueryBody>
    </div>
  );
}

const tip = (key: keyof typeof DEFINITIONS) => ({ title: DEFINITIONS[key] });

function Body({ data }: { data: Revenue }) {
  const last = data.months.at(-1);
  return (
    <div className="an">
      <div className="an-stats an-stats-hero" style={cols(4)}>
        <Stat tone="hero" label={`MRR ${last ? fmtMonth(last.month) : fmtMonth(data.to)}`} value={last ? num(last.mrr) : null} format={(n) => fmtRupiah(String(n))} tip={DEFINITIONS.mrr} />
        <Stat label="Tenant berbayar" value={last?.payingTenants ?? null} format={fmtNumber} note={last ? `${fmtNumber(last.churnedTenants)} churn bulan ini` : undefined} />
        <Stat label="Logo churn" value={last?.logoChurn ?? null} format={formatRatio} tip={DEFINITIONS.logoChurn} />
        <Stat label="NRR" value={last?.nrr ?? null} format={formatRatio} tip={DEFINITIONS.nrr} />
      </div>
      <Card title="MRR per bulan">
        {data.months.length ? <MrrChart months={data.months} /> : <EmptyState icon={LineChart} title="Belum ada data pada rentang ini." />}
      </Card>
      <Section title="Rincian bulanan">
        <DataTable<RevenueMonth>
          rows={data.months}
          csvName={`pendapatan-${data.from}-${data.to}.csv`}
          empty="Belum ada data pada rentang ini."
          columns={[
            { id: 'month', header: 'Bulan', accessorFn: (m) => m.month, cell: (c) => fmtMonth(c.getValue<string>()) },
            { id: 'mrr', header: 'MRR', meta: tip('mrr'), accessorFn: (m) => m.mrr, cell: (c) => fmtRupiah(c.getValue<string>()) },
            { id: 'paying', header: 'Tenant berbayar', accessorFn: (m) => m.payingTenants },
            { id: 'churned', header: 'Tenant churn', accessorFn: (m) => m.churnedTenants },
            { id: 'churn', header: 'Logo churn', meta: tip('logoChurn'), accessorFn: (m) => m.logoChurn, cell: (c) => formatRatio(c.getValue<number | null>()) },
            { id: 'nrr', header: 'NRR', meta: tip('nrr'), accessorFn: (m) => m.nrr, cell: (c) => formatRatio(c.getValue<number | null>()) },
          ]}
        />
      </Section>
      <Section title={`Margin kotor per tenant · ${fmtMonth(data.to)}`} meta={`${fmtNumber(data.tenants.length)} tenant`}>
        <DataTable<RevenueTenant>
          rows={data.tenants}
          csvName={`margin-tenant-${data.to}.csv`}
          empty="Belum ada tenant dengan pendapatan atau biaya pada bulan ini."
          columns={[
            { id: 'tenant', header: 'Tenant', accessorFn: (t) => t.tenantName },
            { id: 'mrr', header: 'MRR', meta: tip('mrr'), accessorFn: (t) => t.mrr, cell: (c) => fmtRupiah(c.getValue<string>()) },
            { id: 'invoiced', header: 'Ditagih', accessorFn: (t) => t.invoiced, cell: (c) => fmtRupiah(c.getValue<string>()) },
            { id: 'cost', header: 'Biaya variabel', accessorFn: (t) => t.variableCost, cell: (c) => fmtRupiah(c.getValue<string>()) },
            { id: 'margin', header: 'Margin kotor', meta: tip('grossMargin'), accessorFn: (t) => t.grossMargin, cell: (c) => fmtRupiah(c.getValue<string>()) },
          ]}
        />
      </Section>
    </div>
  );
}
