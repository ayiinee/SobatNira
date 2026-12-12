import { useQuery } from '@tanstack/react-query';
import { useRouteQuery } from '../routes';
import { useEffect, useRef, useState } from 'react';
import { apiErrorMessage, platformGet } from '../api/client';
import type { Adoption, AdoptionFactory } from '../api/types';
import { DataTable } from '../components/DataTable';
import { initialRange, RangePicker, type DateRange } from '../components/RangePicker';
import { fmtDate, fmtMinutes, fmtNumber } from '../lib/format';

const FUNNEL = ['Foto', 'Draf', 'Direvisi admin', 'Disahkan'];

// ECharts is imported on demand so it lands in its own chunk.
function FunnelChart({ values }: { values: number[] }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let dispose = () => {};
    let cancelled = false;
    void import('echarts').then((echarts) => {
      if (cancelled || !el.current) return;
      const chart = echarts.init(el.current);
      chart.setOption({
        tooltip: {},
        xAxis: { type: 'category', data: FUNNEL },
        yAxis: { type: 'value' },
        series: [{ type: 'bar', data: values }],
      });
      dispose = () => chart.dispose();
    });
    return () => { cancelled = true; dispose(); };
  }, [values]);
  return <div ref={el} role="img" aria-label="Funnel total: foto, draf, revisi admin, disahkan" style={{ height: 280 }} />;
}

export function AdoptionPage({ token }: { token: string }) {
  const query = useRouteQuery();
  const [range, setRange] = useState<DateRange>(() => initialRange(query));
  const q = useQuery({
    queryKey: ['adoption', range, token],
    queryFn: () => platformGet<Adoption>('/platform/metrics/adoption', token, { from: range.from, to: range.to }),
    retry: false,
  });
  return (
    <div>
      <h2>Adopsi</h2>
      <RangePicker value={range} onChange={setRange} />
      {q.isPending ? <p>Memuat…</p> : q.isError ? <p role="alert">{apiErrorMessage(q.error)}</p> : <Body data={q.data} />}
    </div>
  );
}

function Body({ data }: { data: Adoption }) {
  const sum = (k: 'photos' | 'drafts' | 'revisedByAdmin' | 'approved') => data.factories.reduce((a, f) => a + f[k], 0);
  const funnel = [sum('photos'), sum('drafts'), sum('revisedByAdmin'), sum('approved')];
  return (
    <>
      <p><strong>Pabrik aktif mingguan</strong>: {fmtNumber(data.weeklyActiveFactories)}</p>
      <FunnelChart values={funnel} />
      <h3>Funnel per pabrik</h3>
      <DataTable<AdoptionFactory>
        rows={data.factories}
        csvName={`adopsi-${data.from}_${data.to}.csv`}
        empty="Belum ada data pada rentang ini."
        columns={[
          { id: 'tenant', header: 'Tenant', accessorFn: (f) => f.tenantName },
          { id: 'factory', header: 'Pabrik', accessorFn: (f) => f.factoryName },
          { id: 'photos', header: 'Foto', accessorFn: (f) => f.photos },
          { id: 'drafts', header: 'Draf', accessorFn: (f) => f.drafts },
          { id: 'revised', header: 'Direvisi admin', accessorFn: (f) => f.revisedByAdmin },
          { id: 'approved', header: 'Disahkan', accessorFn: (f) => f.approved },
          { id: 'median', header: 'Median waktu sah', accessorFn: (f) => f.medianMinutesToApprove, cell: (c) => fmtMinutes(c.getValue<number | null>()) },
          { id: 'reports', header: 'Ekspor laporan (agen/total)', accessorFn: (f) => `${f.agentReports}/${f.totalReports}` },
          { id: 'sessions', header: 'Sesi agen owner', accessorFn: (f) => f.ownerAgentSessions },
          { id: 'activation', header: 'Hari aktivasi', accessorFn: (f) => f.activationDays, cell: (c) => fmtNumber(c.getValue<number | null>()) },
        ]}
      />
      <h3>Pabrik tidak aktif</h3>
      <DataTable<AdoptionFactory>
        rows={data.factories.filter((f) => f.inactive)}
        csvName={`pabrik-tidak-aktif-${data.from}_${data.to}.csv`}
        empty="Tidak ada pabrik tidak aktif."
        columns={[
          { id: 'tenant', header: 'Tenant', accessorFn: (f) => f.tenantName },
          { id: 'factory', header: 'Pabrik', accessorFn: (f) => f.factoryName },
          { id: 'lastApproved', header: 'Nota sah terakhir', accessorFn: (f) => f.lastApprovedAt, cell: (c) => fmtDate(c.getValue<string | null>()) },
        ]}
      />
    </>
  );
}
