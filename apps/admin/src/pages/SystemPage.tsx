import { useQuery } from '@tanstack/react-query';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { platformGet } from '../api/client';
import type { ConnectionResult, SystemStatus } from '../api/types';
import { fmtDate, fmtNumber } from '../lib/format';
import { Badge, Button, Card, ErrorState, PageHeader } from '../ui';
import { PageSkeleton } from './analytics';
import './ops.css';

const TONE = { ok: 'ok', failed: 'danger', not_configured: 'neutral' } as const;
const LABEL = { ok: 'OK', failed: 'Gagal', not_configured: 'Belum dikonfigurasi' } as const;

export function SystemPage({ token }: { token: string }) {
  const q = useQuery({
    queryKey: ['system-status', token],
    queryFn: () => platformGet<SystemStatus>('/platform/system/status', token),
    refetchInterval: 60_000,
    retry: false,
  });
  const links = [['Railway', import.meta.env.VITE_RAILWAY_URL], ['Sentry', import.meta.env.VITE_SENTRY_URL]]
    .filter(([, url]) => url);
  return (
    <div>
      <PageHeader title="Status sistem" subtitle={q.data ? `Diperiksa pada ${fmtDate(q.data.checkedAt)}` : undefined} actions={<>
        {links.map(([name, url]) => (
          <a key={name} className="ui-btn ui-btn-ghost ui-btn-md" href={url} target="_blank" rel="noreferrer"><ExternalLink size={16} aria-hidden /><span>{name}</span></a>
        ))}
        <Button variant="secondary" icon={RefreshCw} loading={q.isFetching} onClick={() => void q.refetch()}>Periksa lagi</Button>
      </>} />
      {q.isPending ? <PageSkeleton stats={5} /> : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : <Body d={q.data} />}
    </div>
  );
}

function Stuck({ n }: { n: number }) {
  return <span className={n > 0 ? 'op-stuck' : undefined}>{fmtNumber(n)}</span>;
}

function Service({ s }: { s: ConnectionResult }) {
  return (
    <article className="op-service">
      <header><span className={`op-dot is-${s.status}`} aria-hidden />{s.service}<Badge tone={TONE[s.status]}>{LABEL[s.status]}</Badge></header>
      <small>{fmtNumber(s.durationMs)} ms</small>
      {s.status === 'failed' && <small className="op-error">{s.message}</small>}
    </article>
  );
}

function Body({ d }: { d: SystemStatus }) {
  const { ocr, whatsapp, reports } = d.queues;
  return (
    <div className="an">
      <section className="an-section">
        <h3>Layanan</h3>
        <div className="op-services">{d.services.map((s) => <Service key={s.service} s={s} />)}</div>
      </section>
      <section className="an-section">
        <h3>Antrean<small>WhatsApp terkirim terakhir: {fmtDate(whatsapp.lastSentAt)}</small></h3>
        <div className="dt">
          <table>
            <thead><tr><th>Antrean</th><th>Menunggu</th><th>Diproses</th><th>Macet</th></tr></thead>
            <tbody>
              <tr><td>OCR</td>
                {ocr ? <><td>{fmtNumber(ocr.queued)}</td><td>{fmtNumber(ocr.processing)}</td><td><Stuck n={ocr.stuck} /></td></>
                  : <td colSpan={3} className="op-muted">Tabel OCR belum tersedia</td>}</tr>
              <tr><td>WhatsApp</td><td>{fmtNumber(whatsapp.queued)}</td><td>—</td><td><Stuck n={whatsapp.stuck} /></td></tr>
              <tr><td>Laporan</td><td>{fmtNumber(reports.queued)}</td><td>—</td><td><Stuck n={reports.stuck} /></td></tr>
            </tbody>
          </table>
        </div>
      </section>
      <Card title="Gagal terakhir">
        {(ocr?.failedRecent.length ?? 0) + reports.failedRecent.length === 0 ? <p className="op-muted">Tidak ada kegagalan terbaru.</p> : (
          <ul className="op-list">
            {ocr?.failedRecent.map((f) => <li key={f.jobId}>OCR {f.jobId} · {f.errorCode ?? 'tanpa kode'} · {fmtDate(f.at)}</li>)}
            {reports.failedRecent.map((f) => <li key={f.reportId}>Laporan {f.reportId} · {fmtDate(f.at)}</li>)}
          </ul>
        )}
      </Card>
    </div>
  );
}
