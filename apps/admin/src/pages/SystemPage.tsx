import { useQuery } from '@tanstack/react-query';
import { apiErrorMessage, platformGet } from '../api/client';
import type { ConnectionResult, SystemStatus } from '../api/types';
import { fmtDate, fmtNumber } from '../lib/format';

const COLOR = { ok: '#1b7f3b', failed: '#b00020', not_configured: '#777' } as const;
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
      <h2>Status sistem</h2>
      {links.map(([name, url]) => (
        <a key={name} href={url} target="_blank" rel="noreferrer" style={{ marginRight: '1rem' }}>{name}</a>
      ))}
      {q.isPending ? <p>Memuat…</p> : q.isError ? <p role="alert">{apiErrorMessage(q.error)}</p> : <Body d={q.data} />}
    </div>
  );
}

function Stuck({ n }: { n: number }) {
  return <strong style={n > 0 ? { color: COLOR.failed } : undefined}>{fmtNumber(n)}</strong>;
}

function Service({ s }: { s: ConnectionResult }) {
  return (
    <li>
      <span style={{ color: COLOR[s.status], fontWeight: 600 }}>{LABEL[s.status]}</span> {s.service} ({s.durationMs} ms)
      {s.status === 'failed' && <span> — {s.message}</span>}
    </li>
  );
}

function Body({ d }: { d: SystemStatus }) {
  const { ocr, whatsapp, reports } = d.queues;
  return (
    <>
      <p className="muted">Diperiksa pada {fmtDate(d.checkedAt)}</p>
      <h3>Layanan</h3>
      <ul>{d.services.map((s) => <Service key={s.service} s={s} />)}</ul>
      <h3>Antrean</h3>
      <table>
        <thead><tr><th>Antrean</th><th>Menunggu</th><th>Diproses</th><th>Macet</th></tr></thead>
        <tbody>
          <tr><td>OCR</td>
            {ocr ? <><td>{fmtNumber(ocr.queued)}</td><td>{fmtNumber(ocr.processing)}</td><td><Stuck n={ocr.stuck} /></td></>
              : <td colSpan={3} className="muted">Tabel OCR belum tersedia</td>}</tr>
          <tr><td>WhatsApp</td><td>{fmtNumber(whatsapp.queued)}</td><td>—</td><td><Stuck n={whatsapp.stuck} /></td></tr>
          <tr><td>Laporan</td><td>{fmtNumber(reports.queued)}</td><td>—</td><td><Stuck n={reports.stuck} /></td></tr>
        </tbody>
      </table>
      <p className="muted">WhatsApp terkirim terakhir: {fmtDate(whatsapp.lastSentAt)}</p>
      <h3>Gagal terakhir</h3>
      {(ocr?.failedRecent.length ?? 0) + reports.failedRecent.length === 0 ? <p className="muted">Tidak ada kegagalan terbaru.</p> : (
        <ul>
          {ocr?.failedRecent.map((f) => <li key={f.jobId}>OCR {f.jobId} — {f.errorCode ?? 'tanpa kode'} — {fmtDate(f.at)}</li>)}
          {reports.failedRecent.map((f) => <li key={f.reportId}>Laporan {f.reportId} — {fmtDate(f.at)}</li>)}
        </ul>
      )}
    </>
  );
}
