import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { platformGet } from '../api/client';
import type { Page, Tenant, Usage } from '../api/types';
import { DataTable } from '../components/DataTable';
import { useChart } from '../lib/chart-theme';
import { fmtDate, fmtMonth, fmtNumber } from '../lib/format';
import { currentMonth } from '../lib/month';
import { Badge, Card, ErrorState, PageHeader, Stat } from '../ui';
import { cols, PageSkeleton, QueryBody, Section } from './analytics';

const KINDS: [kind: string, label: string][] = [
  ['NOTE_APPROVED', 'Nota disahkan'], ['AI_REPORT', 'Laporan agen'], ['PHOTO', 'Foto'], ['OCR_PAGE', 'Halaman OCR'],
  ['GEMINI_CALL', 'Panggilan Gemini'], ['GEMINI_TOKENS', 'Token Gemini'], ['WHATSAPP_MESSAGE', 'Pesan WhatsApp'],
  ['STORAGE_GB_DAY', 'Storage (GB-hari)'],
];
const STAT_KINDS = ['NOTE_APPROVED', 'PHOTO', 'OCR_PAGE', 'WHATSAPP_MESSAGE'];
const STALE_MS = 30 * 60 * 1000;

interface Row { factoryId: string; tenantName: string; factoryName: string; q: Record<string, number> }

function pivot(items: Usage['items']): Row[] {
  const rows = new Map<string, Row>();
  for (const i of items) {
    const r = rows.get(i.factoryId) ?? { factoryId: i.factoryId, tenantName: i.tenantName, factoryName: i.factoryName, q: {} };
    r.q[i.kind] = i.quantity;
    rows.set(i.factoryId, r);
  }
  return [...rows.values()];
}

function TrendChart({ trend }: { trend: Usage['trend'] }) {
  const option = useMemo(() => {
    const months = [...new Set(trend.map((t) => t.month))].sort();
    return {
      tooltip: { trigger: 'axis' as const },
      legend: {},
      grid: { top: 40 },
      xAxis: { type: 'category' as const, data: months.map(fmtMonth) },
      yAxis: { type: 'value' as const, axisLabel: { formatter: (v: number) => fmtNumber(v) } },
      series: KINDS.filter(([k]) => k === 'NOTE_APPROVED' || k === 'PHOTO').map(([k, label]) => ({
        name: label, type: 'line' as const, smooth: true, symbolSize: 6,
        data: months.map((m) => trend.find((t) => t.month === m && t.kind === k)?.quantity ?? 0),
      })),
    };
  }, [trend]);
  const el = useChart<HTMLDivElement>(option);
  return <div ref={el} className="an-chart" role="img" aria-label="Tren 6 bulan: nota disahkan dan foto" />;
}

export function UsagePage({ token }: { token: string }) {
  const [month, setMonth] = useState(currentMonth);
  const [factoryId, setFactoryId] = useState('');
  const tenants = useInfiniteQuery({
    queryKey: ['tenants', token],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => platformGet<Page<Tenant>>('/platform/tenants', token, { cursor: pageParam, limit: '50' }),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
    retry: false,
  });
  // The picker must list every factory, so keep paging until the list is complete.
  useEffect(() => {
    if (tenants.hasNextPage && !tenants.isFetchingNextPage) void tenants.fetchNextPage();
  }, [tenants]);
  const factories = (tenants.data?.pages.flatMap((p) => p.items) ?? []).flatMap((t) =>
    t.factories.map((f) => ({ id: f.id, label: `${t.name} / ${f.name}` })));

  const q = useQuery({
    queryKey: ['usage', month, factoryId, token],
    queryFn: () => platformGet<Usage>('/platform/usage', token, { month: month || undefined, factoryId }),
    retry: false,
  });
  return (
    <div>
      <PageHeader title="Pemakaian" subtitle="Volume nota, foto, dan layanan yang dipakai tiap pabrik." actions={(
        <div className="an-controls">
          <label>Pabrik
            <select value={factoryId} onChange={(e) => setFactoryId(e.target.value)}>
              <option value="">Semua pabrik</option>
              {factories.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
          </label>
          <label>Bulan <input type="month" value={month} min="2024-01" max={currentMonth()} onChange={(e) => setMonth(e.target.value)} /></label>
        </div>
      )} />
      {tenants.isError && <ErrorState error={tenants.error} onRetry={() => void tenants.refetch()} />}
      <QueryBody q={q} skeleton={<PageSkeleton stats={4} chart />}>{(d) => <Body data={d} />}</QueryBody>
    </div>
  );
}

function Body({ data }: { data: Usage }) {
  // Past months are final, so only the current month can be stale.
  const stale = data.month === currentMonth()
    && (!data.capturedAt || Date.now() - new Date(data.capturedAt).getTime() > STALE_MS);
  const total = (kind: string) => data.items.reduce((a, i) => a + (i.kind === kind ? i.quantity : 0), 0);
  return (
    <div className="an">
      <p className="an-meta">
        {stale ? <Badge tone="warn">Penyapuan pemakaian belum berjalan.</Badge> : <>Data terakhir disapu: {fmtDate(data.capturedAt)}</>}
      </p>
      <div className="an-stats" style={cols(4)}>
        {STAT_KINDS.map((k) => <Stat key={k} label={KINDS.find(([x]) => x === k)![1]} value={total(k)} format={fmtNumber} note={fmtMonth(data.month)} />)}
      </div>
      <Card title="Tren 6 bulan"><TrendChart trend={data.trend} /></Card>
      <Section title={`Pemakaian per pabrik · ${fmtMonth(data.month)}`}>
        <DataTable<Row>
          rows={pivot(data.items)}
          csvName={`pemakaian-${data.month}.csv`}
          empty="Belum ada pemakaian pada bulan ini."
          columns={[
            { id: 'tenant', header: 'Tenant', accessorFn: (r) => r.tenantName },
            { id: 'factory', header: 'Pabrik', accessorFn: (r) => r.factoryName },
            ...KINDS.map(([kind, label]) => ({
              id: kind, header: label, accessorFn: (r: Row) => r.q[kind] ?? 0,
              cell: (c: { getValue: () => unknown }) => fmtNumber(c.getValue() as number),
            })),
          ]}
        />
      </Section>
    </div>
  );
}
