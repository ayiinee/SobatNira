import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { platformGet } from '../api/client';
import type { Adoption, AdoptionFactory } from '../api/types';
import { DataTable } from '../components/DataTable';
import { initialRange, RangePicker, type DateRange } from '../components/RangePicker';
import { useChart } from '../lib/chart-theme';
import { fmtDate, fmtMinutes, fmtNumber, share } from '../lib/format';
import { useRouteQuery } from '../routes';
import { Card, PageHeader, Stat } from '../ui';
import { cols, PageSkeleton, QueryBody, Section } from './analytics';
import { DEFINITIONS } from './revenue-definitions';

const FUNNEL = ['Foto', 'Draf', 'Direvisi admin', 'Disahkan'];

function FunnelChart({ values }: { values: number[] }) {
  const option = useMemo(() => ({
    tooltip: { trigger: 'axis' as const, axisPointer: { type: 'shadow' as const } },
    xAxis: { type: 'category' as const, data: FUNNEL },
    yAxis: { type: 'value' as const, axisLabel: { formatter: (v: number) => fmtNumber(v) } },
    series: [{
      name: 'Jumlah', type: 'bar' as const, barMaxWidth: 56, itemStyle: { borderRadius: [6, 6, 2, 2] },
      data: values.map((value, i) => ({ value, itemStyle: { color: i === values.length - 1 ? '#174B35' : '#9DB8AA' } })),
    }],
  }), [values]);
  const el = useChart<HTMLDivElement>(option);
  return <div ref={el} className="an-chart" role="img" aria-label="Funnel total: foto, draf, revisi admin, disahkan" />;
}

const fmtRatio = (n: number) => n.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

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
      <PageHeader title="Adopsi" subtitle="Seberapa jauh pabrik memakai alur foto sampai nota disahkan."
        actions={<div className="an-controls"><RangePicker value={range} onChange={setRange} /></div>} />
      <QueryBody q={q} skeleton={<PageSkeleton stats={4} hero chart />}>{(d) => <Body data={d} />}</QueryBody>
    </div>
  );
}

function Body({ data }: { data: Adoption }) {
  const funnel = useMemo(() => {
    const sum = (k: 'photos' | 'drafts' | 'revisedByAdmin' | 'approved') => data.factories.reduce((a, f) => a + f[k], 0);
    return [sum('photos'), sum('drafts'), sum('revisedByAdmin'), sum('approved')];
  }, [data]);
  const inactive = data.factories.filter((f) => f.inactive);
  return (
    <div className="an">
      <div className="an-stats an-stats-hero" style={cols(4)}>
        <Stat tone="hero" label="Pabrik aktif mingguan" value={data.weeklyActiveFactories} format={fmtNumber} tip={DEFINITIONS.weeklyActive}
          note={`${fmtNumber(inactive.length)} pabrik tidak aktif`} />
        <Stat label="Foto masuk" value={funnel[0]} format={fmtNumber} />
        <Stat label="Nota disahkan" value={funnel[3]} format={fmtNumber} />
        <Stat label="Nota per foto" value={share(funnel[3], funnel[0])} format={fmtRatio} note="Nota disahkan dibagi foto masuk" />
      </div>
      <Card title="Funnel total"><FunnelChart values={funnel} /></Card>
      <Section title="Funnel per pabrik" meta={`${fmtNumber(data.factories.length)} pabrik`}>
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
      </Section>
      <Section title="Pabrik tidak aktif" meta={`${fmtNumber(inactive.length)} pabrik`}>
        <DataTable<AdoptionFactory>
          rows={inactive}
          csvName={`pabrik-tidak-aktif-${data.from}_${data.to}.csv`}
          empty="Tidak ada pabrik tidak aktif."
          columns={[
            { id: 'tenant', header: 'Tenant', accessorFn: (f) => f.tenantName },
            { id: 'factory', header: 'Pabrik', accessorFn: (f) => f.factoryName },
            { id: 'lastApproved', header: 'Nota sah terakhir', accessorFn: (f) => f.lastApprovedAt, cell: (c) => fmtDate(c.getValue<string | null>()) },
          ]}
        />
      </Section>
    </div>
  );
}
