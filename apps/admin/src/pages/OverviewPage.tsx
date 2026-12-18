import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { RotateCw } from 'lucide-react';
import { useState } from 'react';
import { platformGet } from '../api/client';
import type { Adoption, AiQuality, Costs, Invoice, Overview, QuotaItem, Revenue, SystemStatus } from '../api/types';
import { fmtMonth, fmtNumber, fmtRupiah } from '../lib/format';
import { currentMonth, initialMonth, shiftMonth } from '../lib/month';
import { routeHref, useRouteQuery } from '../routes';
import { Badge, Button, Card, PageHeader, Stat } from '../ui';
import { num, PageSkeleton } from './analytics';
import { attentionItems, delta } from './overview-data';
import {
  AttentionList, CostMix, Delta, FactoryRanking, More, MrrTrend, NoteFlow, PanelBody, QuotaUsage, StatusStrip, TenantMargin,
} from './OverviewPanels';
import { DEFINITIONS, formatRatio, overviewLinks, SMALL_SAMPLE_NOTE } from './revenue-definitions';
import './overview.css';

const rupiah = (n: number) => fmtRupiah(String(n));
const lastDay = (m: string) => `${m}-${String(new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)), 0)).getUTCDate()).padStart(2, '0')}`;

function usePlatform<T>(key: unknown[], path: string, token: string, params: Record<string, string> = {}) {
  return useQuery({ queryKey: ['ov', ...key, token], queryFn: () => platformGet<T>(path, token, params), retry: false });
}

export function OverviewPage({ token }: { token: string }) {
  const query = useRouteQuery();
  const [month, setMonth] = useState(() => initialMonth(query));
  const prevMonth = shiftMonth(month, -1);
  const days = { from: `${month}-01`, to: lastDay(month) };
  const client = useQueryClient();

  // Each panel loads and fails on its own, so one slow endpoint never blanks the page.
  const ov = usePlatform<Overview>(['overview', month], '/platform/overview', token, { month });
  const ovPrev = usePlatform<Overview>(['overview', prevMonth], '/platform/overview', token, { month: prevMonth });
  const rev = usePlatform<Revenue>(['revenue', month], '/platform/metrics/revenue', token, { from: shiftMonth(month, -11), to: month });
  const adoption = usePlatform<Adoption>(['adoption', month], '/platform/metrics/adoption', token, days);
  const quality = usePlatform<AiQuality>(['ai-quality', month], '/platform/metrics/ai-quality', token, days);
  const costs = usePlatform<Costs>(['costs', month], '/platform/costs', token, { month });
  const quota = usePlatform<{ items: QuotaItem[] }>(['quota', month], '/platform/quota', token, { month });
  const invoices = usePlatform<{ items: Invoice[] }>(['invoices'], '/platform/invoices', token);
  const system = usePlatform<SystemStatus>(['system'], '/platform/system/status', token);

  const all: UseQueryResult<unknown>[] = [ov, ovPrev, rev, adoption, quality, costs, quota, invoices, system];
  const fetching = all.some((q) => q.isFetching);
  const updated = Math.max(...all.map((q) => q.dataUpdatedAt));

  const sources: [string, UseQueryResult<unknown>][] = [['sistem', system], ['kuota', quota], ['adopsi', adoption],
    ['kualitas AI', quality], ['biaya', ov], ['tagihan', invoices]];
  const attention = attentionItems({
    month, system: system.data, quota: quota.data?.items, adoption: adoption.data, quality: quality.data,
    missingRates: ov.data?.missingRates, invoices: invoices.data?.items,
  });

  return (
    <div>
      <PageHeader title="Overview" subtitle={`Kesehatan bisnis dan masalah harian, ${fmtMonth(month)}`} actions={(
        <div className="an-controls">
          {updated > 0 && <span className="ov-updated">Diperbarui {new Date(updated).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</span>}
          <Button variant="secondary" size="sm" icon={RotateCw} loading={fetching} onClick={() => void client.invalidateQueries({ queryKey: ['ov'] })}>
            Muat ulang
          </Button>
          <label>Bulan <input type="month" value={month} min="2024-01" max={currentMonth()}
            onChange={(e) => e.target.value && setMonth(e.target.value)} /></label>
        </div>
      )} />
      <div className="ov">
        <StatusStrip q={system} />
        {ov.isPending ? <PageSkeleton stats={5} hero /> : ov.isError ? (
          <Card><PanelBody q={ov}>{() => null}</PanelBody></Card>
        ) : <Kpis o={ov.data} prev={ovPrev.data} />}

        <div className="ov-row ov-row-main">
          <Card title="Pendapatan berulang bulanan" actions={<More href={routeHref({ name: 'revenue' })}>Pendapatan</More>}>
            <PanelBody q={rev} rows={6}>{(r) => <Revenue12 r={r} month={month} weekly={ov.data?.weeklyActiveFactories} />}</PanelBody>
          </Card>
          <AttentionList items={attention} loading={sources.some(([, q]) => q.isPending)}
            failed={sources.filter(([, q]) => q.isError).map(([n]) => n)} />
        </div>

        <div className="ov-row ov-row-flow">
          <Card title="Alur nota dan kualitas AI" actions={<More href={routeHref({ name: 'ai-quality' }, days)} />}>
            <PanelBody q={quality} rows={5}>{(qd) => (
              <PanelBody q={adoption} rows={5}>{(a) => <NoteFlow adoption={a} quality={qd} />}</PanelBody>
            )}</PanelBody>
          </Card>
          <Card title="Komposisi biaya variabel" actions={<More href={routeHref({ name: 'costs' }, { month })} />}>
            <PanelBody q={costs} rows={5}>{(c) => <CostMix costs={c} />}</PanelBody>
          </Card>
        </div>

        <div className="ov-row ov-row-three">
          <Card title="Nota disahkan per pabrik" actions={<More href={routeHref({ name: 'adoption' }, days)} />}>
            <PanelBody q={adoption} rows={6}>{(a) => <FactoryRanking adoption={a} />}</PanelBody>
          </Card>
          <Card title="Pemakaian kuota nota" actions={<More href={routeHref({ name: 'quota' }, { month })} />}>
            <PanelBody q={quota} rows={6}>{(d) => <QuotaUsage items={d.items} />}</PanelBody>
          </Card>
          <Card title="Margin kotor per tenant" actions={<More href={routeHref({ name: 'revenue' }, { from: month, to: month })} />}>
            <PanelBody q={rev} rows={6}>{(r) => (
              <>
                <TenantMargin tenants={r.tenants} />
                <p className="ov-foot" title={DEFINITIONS.grossMargin}>Tagihan terbit atau lunas dikurangi biaya variabel</p>
              </>
            )}</PanelBody>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Kpis({ o, prev }: { o: Overview; prev?: Overview }) {
  const links = overviewLinks(o);
  const r = o.revenue;
  return (
    <div className="ov-kpis">
      <div className="ov-kpi-hero">
        <Stat tone="hero" label={`MRR ${fmtMonth(o.month)}`} value={num(r.mrr)} format={rupiah} href={links.revenue} tip={DEFINITIONS.mrr}
          note={<Delta value={delta(Number(r.mrr), prev && Number(prev.revenue.mrr))} />} />
      </div>
      <Stat label="Nota disahkan" value={o.approvedNotes} format={fmtNumber} href={links.aiQuality}
        note={<Delta value={delta(o.approvedNotes, prev?.approvedNotes)} />} />
      <Stat label="Disahkan tanpa koreksi" value={o.noCorrectionShare} format={formatRatio} href={links.aiQuality}
        note={<Delta points value={o.noCorrectionShare !== null && prev?.noCorrectionShare != null ? o.noCorrectionShare - prev.noCorrectionShare : null} />} />
      <Stat label="Biaya per nota" value={num(o.costPerNote)} format={rupiah} href={links.costs}
        note={<Delta good="down" value={delta(num(o.costPerNote), prev && num(prev.costPerNote))} />} />
      <Stat label="Kuota terlampaui" value={o.quota.exceeded} format={(n) => `${fmtNumber(n)} pabrik`} href={links.quota}
        note={o.quota.exceeded ? <Badge tone="danger">Perlu ditindak</Badge> : `${fmtNumber(o.quota.warning)} mendekati batas dari ${fmtNumber(o.quota.total)}`} />
    </div>
  );
}

function Revenue12({ r, month, weekly }: { r: Revenue; month: string; weekly?: number }) {
  const cur = r.months.find((m) => m.month === month);
  const prev = r.months.find((m) => m.month === shiftMonth(month, -1));
  const diff = cur && prev ? cur.payingTenants - prev.payingTenants : 0;
  return (
    <div className="ov-rev">
      <dl className="ov-facts">
        <div><dt>Tenant berbayar</dt><dd>{fmtNumber(cur?.payingTenants ?? null)}
          {diff !== 0 && <small className={diff > 0 ? 'ov-delta-good' : 'ov-delta-bad'}>{diff > 0 ? '+' : ''}{fmtNumber(diff)}</small>}</dd></div>
        <div title={DEFINITIONS.logoChurn}><dt>Logo churn</dt><dd>{formatRatio(cur?.logoChurn ?? null)}</dd></div>
        <div title={DEFINITIONS.nrr}><dt>NRR</dt><dd>{formatRatio(cur?.nrr ?? null)}</dd></div>
        <div title={DEFINITIONS.weeklyActive}><dt>Pabrik aktif 7 hari</dt><dd>{fmtNumber(weekly ?? null)}</dd></div>
      </dl>
      <MrrTrend months={r.months} selected={month} />
      <p className="ov-foot"><span className="ov-key" aria-hidden />Bulan terpilih. {SMALL_SAMPLE_NOTE}</p>
    </div>
  );
}
