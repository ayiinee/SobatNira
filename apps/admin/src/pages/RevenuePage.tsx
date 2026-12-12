import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { apiErrorMessage, platformGet } from '../api/client';
import type { Revenue, RevenueMonth, RevenueTenant } from '../api/types';
import { DataTable } from '../components/DataTable';
import { fmtMonth, fmtNumber, fmtRupiah } from '../lib/format';
import { currentMonth } from '../lib/month';
import { useRouteQuery } from '../routes';
import { DEFINITIONS, formatRatio, SMALL_SAMPLE_NOTE } from './revenue-definitions';

const MONTH = /^\d{4}-\d{2}$/;
const shiftMonth = (m: string, delta: number) => {
  const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)) - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
};

// ECharts is imported on demand so it lands in its own chunk.
function MrrChart({ months }: { months: RevenueMonth[] }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let dispose = () => {};
    let cancelled = false;
    void import('echarts').then((echarts) => {
      if (cancelled || !el.current) return;
      const chart = echarts.init(el.current);
      chart.setOption({
        tooltip: {},
        xAxis: { type: 'category', data: months.map((m) => m.month) },
        yAxis: { type: 'value' },
        series: [{ type: 'line', data: months.map((m) => Number(m.mrr)) }],
      });
      dispose = () => chart.dispose();
    });
    return () => { cancelled = true; dispose(); };
  }, [months]);
  return <div ref={el} role="img" aria-label="MRR per bulan" style={{ height: 280 }} />;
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
      <h2>Pendapatan</h2>
      <label>Dari <input type="month" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>{' '}
      <label>Sampai <input type="month" value={to} min={from} max={currentMonth()} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
      <p>{SMALL_SAMPLE_NOTE}</p>
      {q.isPending ? <p>Memuat…</p> : q.isError ? <p role="alert">{apiErrorMessage(q.error)}</p> : <Body data={q.data} />}
    </div>
  );
}

const tip = (key: keyof typeof DEFINITIONS) => ({ title: DEFINITIONS[key] });

function Body({ data }: { data: Revenue }) {
  return (
    <>
      <MrrChart months={data.months} />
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
      <h3>Margin kotor per tenant ({fmtMonth(data.to)})</h3>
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
      <p>{fmtNumber(data.tenants.length)} tenant.</p>
    </>
  );
}
