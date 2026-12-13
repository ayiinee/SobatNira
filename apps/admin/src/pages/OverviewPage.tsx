import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { platformGet } from '../api/client';
import type { Overview } from '../api/types';
import { fmtNumber, fmtRupiah } from '../lib/format';
import { currentMonth, initialMonth } from '../lib/month';
import { useRouteQuery } from '../routes';
import { Badge, PageHeader, Stat } from '../ui';
import { cols, num, PageSkeleton, QueryBody } from './analytics';
import { DEFINITIONS, formatRatio, overviewLinks, SMALL_SAMPLE_NOTE } from './revenue-definitions';

const rupiah = (n: number) => fmtRupiah(String(n));

export function OverviewPage({ token }: { token: string }) {
  const query = useRouteQuery();
  const [month, setMonth] = useState(() => initialMonth(query));
  const q = useQuery({
    queryKey: ['overview', month, token],
    queryFn: () => platformGet<Overview>('/platform/overview', token, { month }),
    retry: false,
  });
  return (
    <div>
      <PageHeader title="Overview" subtitle="Pendapatan, pemakaian, dan biaya dalam satu bulan."
        actions={<div className="an-controls"><label>Bulan <input type="month" value={month} min="2024-01" max={currentMonth()}
          onChange={(e) => e.target.value && setMonth(e.target.value)} /></label></div>} />
      <QueryBody q={q} skeleton={<PageSkeleton stats={4} hero />}>{(o) => <Cards o={o} />}</QueryBody>
    </div>
  );
}

function Cards({ o }: { o: Overview }) {
  const links = overviewLinks(o);
  const r = o.revenue;
  return (
    <div className="an-stats an-stats-hero" style={cols(4)}>
      <div className="an-cell an-tall">
        <Stat tone="hero" label="MRR" value={num(r.mrr)} format={rupiah} href={links.revenue} tip={DEFINITIONS.mrr}
          note={(
            <span className="an-note">
              <span>{fmtNumber(r.payingTenants)} tenant berbayar</span>
              <span title={DEFINITIONS.logoChurn}>Logo churn {formatRatio(r.logoChurn)}</span>
              <span title={DEFINITIONS.nrr}>NRR {formatRatio(r.nrr)}</span>
              <span>{SMALL_SAMPLE_NOTE}</span>
            </span>
          )} />
      </div>
      <Stat label="Pabrik aktif mingguan" value={o.weeklyActiveFactories} format={fmtNumber} href={links.adoption} tip={DEFINITIONS.weeklyActive} />
      <Stat label="Nota disahkan" value={o.approvedNotes} format={fmtNumber} href={links.aiQuality} />
      <Stat label="Tanpa koreksi" value={o.noCorrectionShare} format={formatRatio} href={links.aiQuality} />
      <div className="an-cell an-span-2">
        <Stat label="Biaya per nota" value={num(o.costPerNote)} format={rupiah} href={links.costs}
          note={(
            <span className="an-note">
              <span>Biaya variabel {fmtRupiah(o.variableCost)}</span>
              {o.missingRates.length > 0 && <Badge tone="warn">Tarif belum diisi: {o.missingRates.join(', ')}</Badge>}
            </span>
          )} />
      </div>
      <Stat label="Status kuota" value={o.quota.exceeded} format={(n) => `${fmtNumber(n)} terlampaui`} href={links.quota}
        note={`${fmtNumber(o.quota.warning)} mendekati, ${fmtNumber(o.quota.noPlan)} tanpa paket, dari ${fmtNumber(o.quota.total)} pabrik`} />
    </div>
  );
}
