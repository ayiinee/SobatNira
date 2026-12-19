import type { UseQueryResult } from '@tanstack/react-query';
import { ArrowDownRight, ArrowUpRight, CheckCircle2, ChevronRight, LineChart, Minus } from 'lucide-react';
import type { EChartsOption } from 'echarts';
import { useMemo, useState, type ReactNode } from 'react';
import type { Adoption, AiQuality, Costs, QuotaItem, RevenueMonth, RevenueTenant, SystemStatus } from '../api/types';
import { useChart } from '../lib/chart-theme';
import { fmtMonth, fmtNumber, fmtPercent, fmtRupiah } from '../lib/format';
import { routeHref } from '../routes';
import { Card, EmptyState, ErrorState, SkeletonRows } from '../ui';
import { kindLabel } from './CostsPage';
import { type Attention, costShares, factoryRanking, noteFlow, quotaRows } from './overview-data';
import './ops.css';

// Loading → skeleton rows, error → retry, otherwise the panel body.
export function PanelBody<T>({ q, rows = 4, children }: { q: UseQueryResult<T>; rows?: number; children: (data: T) => ReactNode }) {
  if (q.isPending) return <SkeletonRows rows={rows} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  return <>{children(q.data)}</>;
}

export const More = ({ href, children = 'Lihat detail' }: { href: string; children?: ReactNode }) => (
  <a className="ov-more" href={href}>{children}<ChevronRight size={14} aria-hidden /></a>
);

const pct = (n: number) => `${(n * 100).toLocaleString('id-ID', { maximumFractionDigits: 1 })}%`;
const time = (iso: string) => new Date(iso).toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });
const jt = (v: number) => `Rp ${(v / 1e6).toLocaleString('id-ID', { maximumFractionDigits: 1 })} jt`;

// Change vs the previous month. `good` says which direction is good news; `points` shows ratios as percentage points.
export function Delta({ value, good = 'up', points }: { value: number | null; good?: 'up' | 'down'; points?: boolean }) {
  if (value === null) return <span className="ov-delta">Belum ada pembanding</span>;
  const flat = Math.abs(value) < 0.0005;
  const tone = flat ? '' : (value > 0) === (good === 'up') ? ' ov-delta-good' : ' ov-delta-bad';
  const Icon = flat ? Minus : value > 0 ? ArrowUpRight : ArrowDownRight;
  const size = points ? `${(Math.abs(value) * 100).toLocaleString('id-ID', { maximumFractionDigits: 1 })} poin` : pct(Math.abs(value));
  return (
    <span className={`ov-delta${tone}`}>
      <Icon size={14} aria-hidden />{flat ? 'Tetap' : size} dari bulan lalu
    </span>
  );
}

export function StatusStrip({ q }: { q: UseQueryResult<SystemStatus> }) {
  if (q.isPending) return <div className="ov-strip" role="status" aria-label="Memuat status sistem"><span className="ov-strip-text">Memeriksa layanan…</span></div>;
  if (q.isError) return (
    <div className="ov-strip ov-strip-danger" role="alert">
      <span className="ov-dot" /><span className="ov-strip-text">Status sistem gagal dimuat</span>
      <button type="button" className="ov-link-btn" onClick={() => void q.refetch()}>Coba lagi</button>
    </div>
  );
  const s = q.data;
  const failed = s.services.filter((x) => x.status === 'failed');
  const stuck = (s.queues.ocr?.stuck ?? 0) + s.queues.whatsapp.stuck + s.queues.reports.stuck;
  const tone = failed.length || stuck ? 'danger' : 'ok';
  const queues: [string, number, number][] = [
    ...(s.queues.ocr ? [['OCR', s.queues.ocr.queued + s.queues.ocr.processing, s.queues.ocr.stuck] as [string, number, number]] : []),
    ['WhatsApp', s.queues.whatsapp.queued, s.queues.whatsapp.stuck],
    ['Laporan', s.queues.reports.queued, s.queues.reports.stuck],
  ];
  return (
    <a className={`ov-strip ov-strip-${tone}`} href={routeHref({ name: 'system' })}>
      <span className="ov-dot" aria-hidden />
      <span className="ov-strip-text">
        {failed.length ? `${fmtNumber(failed.length)} layanan gagal: ${failed.map((f) => f.service).join(', ')}` : 'Semua layanan terhubung'}
      </span>
      <span className="ov-strip-queues">
        {queues.map(([name, open, stk]) => (
          <span key={name} className={stk ? 'ov-q-bad' : undefined}>
            {name} <b>{fmtNumber(open)}</b> antre{stk ? `, ${fmtNumber(stk)} macet` : ''}
          </span>
        ))}
      </span>
      <span className="ov-strip-time">Dicek {time(s.checkedAt)}</span>
      <ChevronRight size={16} aria-hidden />
    </a>
  );
}

const ATTN_MAX = 6;

export function AttentionList({ items, loading, failed }: { items: Attention[]; loading: boolean; failed: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <Card title="Perlu perhatian" actions={<span className="ov-count">{loading ? 'Memuat…' : fmtNumber(items.length)}</span>} padded={false}>
      {items.length === 0 && !loading && failed.length === 0 ? (
        <EmptyState icon={CheckCircle2} title="Tidak ada yang perlu ditangani" body="Sistem, kuota, dan tagihan dalam batas wajar." />
      ) : (
        <ul className="ov-attn">
          {(open ? items : items.slice(0, ATTN_MAX)).map((a) => (
            <li key={a.id}>
              <a href={a.href} className={`ov-attn-${a.tone}`}>
                <span className="ov-dot" aria-hidden />
                <span className="ov-attn-text"><b>{a.title}</b>{a.detail && <small>{a.detail}</small>}</span>
                <ChevronRight size={16} aria-hidden />
              </a>
            </li>
          ))}
          {failed.map((f) => <li key={f} className="ov-attn-failed">Data {f} gagal dimuat, daftar ini mungkin belum lengkap</li>)}
          {items.length > ATTN_MAX && (
            <li><button type="button" className="ov-attn-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? 'Tampilkan lebih sedikit' : `Tampilkan ${fmtNumber(items.length - ATTN_MAX)} lainnya`}
            </button></li>
          )}
          {loading && <li className="ov-attn-loading"><SkeletonRows rows={2} /></li>}
        </ul>
      )}
    </Card>
  );
}

export function MrrTrend({ months, selected }: { months: RevenueMonth[]; selected: string }) {
  const option = useMemo((): EChartsOption => {
    const i = months.findIndex((m) => m.month === selected);
    const short = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleString('id-ID', { timeZone: 'UTC', month: 'short' });
    return {
      grid: { left: 8, right: 16, top: 16, bottom: 8, containLabel: true },
      tooltip: {
        trigger: 'axis' as const,
        formatter: (p: unknown) => {
          const m = months[(p as { dataIndex: number }[])[0].dataIndex];
          return `<b>${fmtMonth(m.month)}</b><br/>MRR ${fmtRupiah(m.mrr)}<br/>${fmtNumber(m.payingTenants)} tenant berbayar`;
        },
      },
      xAxis: { type: 'category' as const, boundaryGap: false, data: months.map((m) => short(m.month)) },
      yAxis: { type: 'value' as const, splitNumber: 4, axisLabel: { formatter: (v: number) => (v === 0 ? '0' : jt(v)) } },
      series: [{
        name: 'MRR', type: 'line' as const, smooth: 0.35, symbol: 'circle', symbolSize: 6, showSymbol: false,
        lineStyle: { width: 2.5, color: '#174B35' }, itemStyle: { color: '#174B35' },
        areaStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: 'rgba(23,75,53,.16)' }, { offset: 1, color: 'rgba(23,75,53,0)' }] } },
        data: months.map((m) => Number(m.mrr)),
        markPoint: i < 0 ? undefined : {
          symbol: 'circle', symbolSize: 12, itemStyle: { color: '#D3A734', borderColor: '#fff', borderWidth: 3 },
          label: { show: false }, data: [{ name: 'Bulan terpilih', coord: [i, Number(months[i].mrr)] }],
        },
        markLine: i < 0 ? undefined : {
          symbol: 'none', silent: true, label: { show: false }, lineStyle: { color: '#D3A734', type: 'dashed', width: 1 },
          data: [{ xAxis: i }],
        },
      }],
    };
  }, [months, selected]);
  const el = useChart<HTMLDivElement>(option);
  if (!months.length) return <EmptyState icon={LineChart} title="Belum ada pendapatan tercatat" />;
  return <div ref={el} className="ov-chart" role="img" aria-label={`MRR per bulan, ${fmtMonth(months[0].month)} sampai ${fmtMonth(months.at(-1)!.month)}`} />;
}

const BAR_MAX = 6;

export function FactoryRanking({ adoption }: { adoption: Adoption }) {
  const rows = factoryRanking(adoption);
  if (!rows.length) return <EmptyState icon={LineChart} title="Belum ada pabrik" />;
  const top = rows.slice(0, BAR_MAX);
  const max = Math.max(1, ...top.map((r) => r.approved));
  const idle = rows.filter((r) => r.inactive).length;
  return (
    <>
      <ol className="ov-bars">
        {top.map((r) => (
          <li key={r.id} className={r.inactive ? 'ov-bar-idle' : undefined}>
            <span className="ov-bar-name"><b>{r.name}</b><small>{r.inactive ? 'Tidak aktif' : r.tenant}</small></span>
            <span className="ov-bar-value">{fmtNumber(r.approved)}</span>
            <span className="ov-bar-track"><i style={{ width: `${(r.approved / max) * 100}%` }} /></span>
          </li>
        ))}
      </ol>
      <p className="ov-foot">
        {rows.length > BAR_MAX ? `${fmtNumber(rows.length - BAR_MAX)} pabrik lain tidak ditampilkan. ` : ''}
        {idle ? `${fmtNumber(idle)} pabrik tidak aktif.` : 'Semua pabrik aktif.'}
      </p>
    </>
  );
}

export function QuotaUsage({ items }: { items: QuotaItem[] }) {
  const rows = quotaRows(items).slice(0, BAR_MAX);
  if (!rows.length) return <EmptyState icon={LineChart} title="Belum ada pabrik berpaket" />;
  return (
    <ol className="ov-quota">
      {rows.map((r) => (
        <li key={r.id}>
          <span className="ov-bar-name"><b>{r.name}</b><small>{r.plan}</small></span>
          <span className={`ov-quota-pct${r.level === 'EXCEEDED' ? ' ov-q-bad' : r.level === 'WARNING' ? ' ov-q-warn' : ''}`}>{pct(r.ratio)}</span>
          <span className={`op-bar${r.level === 'EXCEEDED' ? ' op-bar-danger' : r.level === 'WARNING' ? ' op-bar-warn' : ''}`}>
            <i style={{ width: `${Math.min(r.ratio, 1) * 100}%` }} />
          </span>
          <small className="ov-quota-used">{fmtNumber(r.used)} dari {fmtNumber(r.quota)} nota</small>
        </li>
      ))}
    </ol>
  );
}

// The note pipeline: each band is as wide as its share of incoming photos.
export function NoteFlow({ adoption, quality }: { adoption: Adoption; quality: AiQuality }) {
  const steps = noteFlow(adoption, quality);
  const first = Math.max(1, steps[0].value);
  const failRate = quality.attempts ? quality.failedAttempts / quality.attempts : null;
  return (
    <div className="ov-flow">
      <ol className="ov-flow-steps">
        {steps.map((s, i) => (
          <li key={s.label} className={i === steps.length - 1 ? 'ov-flow-goal' : undefined}>
            <span className="ov-flow-label">{s.label}</span>
            <b>{fmtNumber(s.value)}</b>
            <span className="ov-flow-band"><i style={{ width: `${Math.min(100, Math.max(2, (s.value / first) * 100))}%` }} /></span>
            <small>{stepNote(s.value, i === 0 ? null : steps[i - 1].value)}</small>
          </li>
        ))}
      </ol>
      <dl className="ov-facts">
        <div><dt>Latensi p50 / p95</dt><dd>{sec(quality.latencyP50Ms)} / {sec(quality.latencyP95Ms)}</dd></div>
        <div><dt>Percobaan gagal</dt><dd>{fmtPercent(failRate)}</dd></div>
        <div><dt>Fallback Gemini</dt><dd>{fmtPercent(quality.geminiFallbackShare)}</dd></div>
        <div><dt>Foto per nota</dt><dd className={quality.photosAlarm ? 'ov-q-warn' : undefined}>
          {quality.photosPerApprovedNote === null ? '—' : quality.photosPerApprovedNote.toLocaleString('id-ID', { maximumFractionDigits: 1 })}
        </dd></div>
      </dl>
    </div>
  );
}
// Notes approved this month may come from drafts of last month, so a stage can exceed the one before it.
const stepNote = (v: number, before: number | null) =>
  before === null ? 'Titik awal' : !before || v > before ? 'Termasuk sisa bulan lalu' : `${pct(v / before)} dari tahap sebelumnya`;
const sec = (ms: number | null) => (ms === null ? '—' : `${(ms / 1000).toLocaleString('id-ID', { maximumFractionDigits: 1 })} dtk`);

const MIX = ['#174B35', '#4A7160', '#7F9C8F', '#B4C7BD', '#D6E0DA', '#E9EFEB'];

export function CostMix({ costs }: { costs: Costs }) {
  const { items, total, missing } = costShares(costs);
  if (!items.length) return <EmptyState icon={LineChart} title="Belum ada biaya tercatat" />;
  return (
    <div className="ov-mix">
      <div className="ov-mix-total"><b>{fmtRupiah(String(total))}</b><small>{fmtNumber(costs.totals.approvedNotes)} nota disahkan</small></div>
      <div className="ov-mix-bar" role="img" aria-label={items.map((x) => `${kindLabel(x.kind)} ${pct(x.share)}`).join(', ')}>
        {items.map((x, i) => <i key={x.kind} style={{ flexGrow: x.share, background: MIX[Math.min(i, MIX.length - 1)] }} />)}
      </div>
      <ul className="ov-mix-list">
        {items.map((x, i) => (
          <li key={x.kind}>
            <span className="ov-swatch" style={{ background: MIX[Math.min(i, MIX.length - 1)] }} />
            <span>{kindLabel(x.kind)}</span>
            <span className="ov-num">{fmtRupiah(String(x.cost))}</span>
            <span className="ov-num ov-muted">{pct(x.share)}</span>
          </li>
        ))}
      </ul>
      {missing.length > 0 && <p className="ov-foot ov-q-warn">Belum dihitung karena tarif kosong: {missing.map(kindLabel).join(', ')}</p>}
    </div>
  );
}

export function TenantMargin({ tenants }: { tenants: RevenueTenant[] }) {
  const rows = [...tenants].sort((a, b) => Number(b.grossMargin) - Number(a.grossMargin)).slice(0, BAR_MAX);
  if (!rows.length) return <EmptyState icon={LineChart} title="Belum ada tenant dengan pendapatan" />;
  return (
    <table className="ov-table">
      <thead><tr><th>Tenant</th><th>Ditagih</th><th>Margin</th></tr></thead>
      <tbody>
        {rows.map((t) => {
          const m = Number(t.grossMargin), inv = Number(t.invoiced);
          return (
            <tr key={t.tenantId}>
              <td>{t.tenantName}</td>
              <td className="ov-num">{jt(inv)}</td>
              <td className={`ov-num${m < 0 ? ' ov-q-bad' : ''}`}>{jt(m)}<small>{inv ? pct(m / inv) : '—'}</small></td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
