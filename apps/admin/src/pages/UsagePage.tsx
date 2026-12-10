import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { apiErrorMessage, platformGet } from '../api/client';
import type { Page, Tenant, Usage } from '../api/types';
import { DataTable } from '../components/DataTable';
import { fmtDate, fmtMonth, fmtNumber } from '../lib/format';

const KINDS: [kind: string, label: string][] = [
  ['NOTE_APPROVED', 'Nota disahkan'], ['AI_REPORT', 'Laporan agen'], ['PHOTO', 'Foto'], ['OCR_PAGE', 'Halaman OCR'],
  ['GEMINI_CALL', 'Panggilan Gemini'], ['GEMINI_TOKENS', 'Token Gemini'], ['WHATSAPP_MESSAGE', 'Pesan WhatsApp'],
  ['STORAGE_GB_DAY', 'Storage (GB-hari)'],
];
const STALE_MS = 30 * 60 * 1000;
const currentMonth = () =>
  new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }).slice(0, 7);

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

// ECharts is imported on demand so it lands in its own chunk.
function TrendChart({ trend }: { trend: Usage['trend'] }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let dispose = () => {};
    let cancelled = false;
    void import('echarts').then((echarts) => {
      if (cancelled || !el.current) return;
      const months = [...new Set(trend.map((t) => t.month))].sort();
      const chart = echarts.init(el.current);
      chart.setOption({
        tooltip: { trigger: 'axis' },
        legend: {},
        xAxis: { type: 'category', data: months.map(fmtMonth) },
        yAxis: { type: 'value' },
        series: KINDS.filter(([k]) => k === 'NOTE_APPROVED' || k === 'PHOTO').map(([k, label]) => ({
          name: label, type: 'line',
          data: months.map((m) => trend.find((t) => t.month === m && t.kind === k)?.quantity ?? 0),
        })),
      });
      dispose = () => chart.dispose();
    });
    return () => { cancelled = true; dispose(); };
  }, [trend]);
  return <div ref={el} role="img" aria-label="Tren 6 bulan: nota disahkan dan foto" style={{ height: 280 }} />;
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
      <h2>Pemakaian</h2>
      <label>Bulan <input type="month" value={month} min="2024-01" max={currentMonth()} onChange={(e) => setMonth(e.target.value)} /></label>{' '}
      <label>Pabrik{' '}
        <select value={factoryId} onChange={(e) => setFactoryId(e.target.value)}>
          <option value="">Semua pabrik</option>
          {factories.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
        </select>
      </label>
      {tenants.isError && <p role="alert">{apiErrorMessage(tenants.error)}</p>}
      {q.isPending ? <p>Memuat…</p> : q.isError ? <p role="alert">{apiErrorMessage(q.error)}</p> : <Body data={q.data} />}
    </div>
  );
}

function Body({ data }: { data: Usage }) {
  // Past months are final, so only the current month can be stale.
  const stale = data.month === currentMonth()
    && (!data.capturedAt || Date.now() - new Date(data.capturedAt).getTime() > STALE_MS);
  return (
    <>
      {stale
        ? <p role="alert">Penyapuan pemakaian belum berjalan.</p>
        : <p>Data terakhir disapu: {fmtDate(data.capturedAt)}</p>}
      <TrendChart trend={data.trend} />
      <h3>Pemakaian per pabrik · {fmtMonth(data.month)}</h3>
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
    </>
  );
}
