import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { apiErrorMessage, platformGet } from '../api/client';
import type { Overview } from '../api/types';
import { fmtNumber, fmtRupiah } from '../lib/format';
import { currentMonth, initialMonth } from '../lib/month';
import { useRouteQuery } from '../routes';
import { DEFINITIONS, formatRatio, overviewLinks, SMALL_SAMPLE_NOTE } from './revenue-definitions';

const card = { display: 'block', border: '1px solid #ccc', borderRadius: 6, padding: 12, color: 'inherit', textDecoration: 'none' };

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
      <h2>Overview</h2>
      <label>Bulan <input type="month" value={month} min="2024-01" max={currentMonth()}
        onChange={(e) => e.target.value && setMonth(e.target.value)} /></label>
      {q.isPending ? <p>Memuat…</p> : q.isError ? <p role="alert">{apiErrorMessage(q.error)}</p> : <Cards o={q.data} />}
    </div>
  );
}

function Cards({ o }: { o: Overview }) {
  const links = overviewLinks(o);
  const r = o.revenue;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12, marginTop: 12 }}>
      <a href={links.adoption} style={card} title={DEFINITIONS.weeklyActive}>
        <small>Pabrik aktif mingguan</small><strong style={{ display: 'block', fontSize: 24 }}>{fmtNumber(o.weeklyActiveFactories)}</strong>
      </a>
      <a href={links.aiQuality} style={card}>
        <small>Nota disahkan</small><strong style={{ display: 'block', fontSize: 24 }}>{fmtNumber(o.approvedNotes)}</strong>
      </a>
      <a href={links.aiQuality} style={card}>
        <small>Tanpa koreksi</small><strong style={{ display: 'block', fontSize: 24 }}>{formatRatio(o.noCorrectionShare)}</strong>
      </a>
      <a href={links.costs} style={card}>
        <small>Biaya per nota</small><strong style={{ display: 'block', fontSize: 24 }}>{fmtRupiah(o.costPerNote)}</strong>
        <small>Biaya variabel {fmtRupiah(o.variableCost)}</small>
        {o.missingRates.length > 0 && <small style={{ display: 'block' }}>Tarif belum diisi: {o.missingRates.join(', ')}</small>}
      </a>
      <a href={links.quota} style={card}>
        <small>Status kuota</small>
        <strong style={{ display: 'block', fontSize: 24 }}>{fmtNumber(o.quota.exceeded)} terlampaui</strong>
        <small>{fmtNumber(o.quota.warning)} mendekati, {fmtNumber(o.quota.noPlan)} tanpa paket, dari {fmtNumber(o.quota.total)} pabrik</small>
      </a>
      <a href={links.revenue} style={card}>
        <small title={DEFINITIONS.mrr}>MRR</small><strong style={{ display: 'block', fontSize: 24 }}>{fmtRupiah(r.mrr)}</strong>
        <small>{fmtNumber(r.payingTenants)} tenant berbayar</small>
        <small style={{ display: 'block' }} title={DEFINITIONS.logoChurn}>Logo churn {formatRatio(r.logoChurn)}</small>
        <small style={{ display: 'block' }} title={DEFINITIONS.nrr}>NRR {formatRatio(r.nrr)}</small>
        <small style={{ display: 'block' }}>{SMALL_SAMPLE_NOTE}</small>
      </a>
    </div>
  );
}
