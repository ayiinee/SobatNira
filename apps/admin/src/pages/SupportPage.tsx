import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, FileText, KeyRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiErrorMessage, platformGet, platformSend } from '../api/client';
import { PlatformAccessError } from '../api/platform';
import type { SupportNote, SupportNoteDetail, SupportStatus } from '../api/types';
import { ActionDialog } from '../components/ActionDialog';
import { DataTable } from '../components/DataTable';
import { fmtDate } from '../lib/format';
import { routeHref } from '../routes';
import { Badge, Button, Card, ErrorState, PageHeader, Segmented, SkeletonRows } from '../ui';
import './ops.css';

export const SUPPORT_CLOSED = 'Izin akses support tidak aktif.';
export const isSupportClosed = (err: unknown) => err instanceof PlatformAccessError && err.status === 403;
const message = (err: unknown) => (isSupportClosed(err) ? SUPPORT_CLOSED : apiErrorMessage(err));
const REQUEST_STATUS = { PENDING: 'Menunggu owner', APPROVED: 'Disetujui', REJECTED: 'Ditolak', EXPIRED: 'Kedaluwarsa' } as const;
const REQUEST_TONE = { PENDING: 'warn', APPROVED: 'ok', REJECTED: 'danger', EXPIRED: 'neutral' } as const;
const NOTE_STATUS = [['VALIDATED', 'Sudah disahkan'], ['PENDING_VALIDATION', 'Menunggu admin'],
  ['RETURNED_FOR_CORRECTION', 'Dikembalikan'], ['MANUAL_REVIEW_REQUIRED', 'Perlu input manual']] as const;
// Partner data must not outlive the grant in the browser: never cached, refetched on every mount.
const PARTNER = { gcTime: 0, staleTime: 0, retry: false } as const;

const STEPS = ['Diminta', 'Disetujui pemilik', 'Dibuka', 'Berakhir'];
// Where the newest request and the grant stand: steps before `done` are complete; a rejected or expired request stops at step 2.
export function supportSteps(s: Pick<SupportStatus, 'active' | 'requests'>): { label: string; state: 'done' | 'current' | 'bad' | '' }[] {
  const last = [...s.requests].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const done = s.active ? 3 : !last ? 0 : last.status === 'APPROVED' ? 4 : 1;
  const bad = !s.active && (last?.status === 'REJECTED' || last?.status === 'EXPIRED') ? REQUEST_STATUS[last.status] : null;
  return STEPS.map((label, i) => ({
    label: i === 1 && bad ? bad : label,
    state: i < done ? 'done' : i === done ? (bad ? 'bad' : 'current') : '',
  }));
}

function Steps({ s }: { s: SupportStatus }) {
  return (
    <ol className="op-steps" aria-label="Status izin">
      {supportSteps(s).map((st) => (
        <li key={st.label} className={st.state ? `is-${st.state}` : undefined} aria-current={st.state === 'current' ? 'step' : undefined}>
          <span className="op-dot" aria-hidden>{st.state === 'done' && <Check size={11} strokeWidth={3} />}</span>
          {st.label}
        </li>
      ))}
    </ol>
  );
}

export function SupportPage({ token, factoryId }: { token: string; factoryId: string }) {
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  const status = useQuery({
    queryKey: ['support-status', factoryId, token],
    queryFn: () => platformGet<SupportStatus>(`/platform/factories/${factoryId}/support`, token),
    retry: false, refetchInterval: 60_000,
  });
  const closed = () => qc.invalidateQueries({ queryKey: ['support-status', factoryId] });
  const s = status.data;
  const pending = s?.requests.some((r) => r.status === 'PENDING');
  return (
    <div>
      <PageHeader title="Akses support" subtitle={[s?.factoryName, s?.tenantName].filter(Boolean).join(' · ') || undefined}
        actions={<a className="op-link" href={routeHref({ name: 'tenants' })}>← Daftar tenant</a>} />
      {status.isPending ? <SkeletonRows rows={5} /> : status.isError ? <ErrorState error={status.error} onRetry={() => void status.refetch()} /> : (
        <div className="an">
          <Card title="Izin akses">
            <Steps s={s!} />
            <p className="op-status">
              {s!.active
                ? <>Izin aktif sampai <strong>{fmtDate(s!.active.expiresAt)}</strong>, diberikan oleh {s!.active.grantedBy ?? 'owner'}.</>
                : 'Belum ada izin aktif.'}
            </p>
            <p className="op-muted">Data pabrik hanya bisa dibaca selama owner memberi izin. Setiap pembukaan tercatat dan terlihat oleh owner.</p>
            {!s!.active && (
              <div className="op-acts">
                <Button icon={KeyRound} disabled={pending} onClick={() => setAsking(true)}>Minta akses ke owner</Button>
                {pending && <span className="op-muted">Permintaan masih menunggu jawaban owner.</span>}
              </div>
            )}
          </Card>
          {s!.requests.length > 0 && (
            <section className="an-section">
              <h3>Permintaan</h3>
              <DataTable
                rows={s!.requests}
                csvName="permintaan-support.csv"
                empty="Belum ada permintaan."
                columns={[
                  { id: 'createdAt', header: 'Diminta', accessorFn: (r) => r.createdAt, cell: (c) => fmtDate(c.getValue<string>()) },
                  { id: 'by', header: 'Oleh', accessorFn: (r) => r.requestedBy ?? '' },
                  { id: 'reason', header: 'Alasan', accessorFn: (r) => r.reason },
                  { id: 'status', header: 'Status', accessorFn: (r) => REQUEST_STATUS[r.status],
                    cell: (c) => <Badge tone={REQUEST_TONE[c.row.original.status]}>{c.getValue<string>()}</Badge> },
                ]}
              />
            </section>
          )}
          {s!.active && <SupportData token={token} factoryId={factoryId} onClosed={closed} />}
        </div>
      )}
      {asking && (
        <ActionDialog
          title="Minta akses support" confirmLabel="Kirim permintaan" reasonRequired
          successMessage="Permintaan terkirim. Owner bisa menyetujui atau menolaknya dari aplikasi dalam 72 jam."
          onClose={() => setAsking(false)}
          onSubmit={async (_v, reason, key) => {
            await platformSend('POST', `/platform/factories/${factoryId}/support-requests`, token, { reason }, { idempotencyKey: key });
            await Promise.all([closed(), qc.invalidateQueries({ queryKey: ['audit'] })]);
          }}
        />
      )}
    </div>
  );
}

type Tab = 'notes' | 'production' | 'profit';

function SupportData({ token, factoryId, onClosed }: { token: string; factoryId: string; onClosed: () => void }) {
  const [tab, setTab] = useState<Tab>('notes');
  const base = `/platform/support/${factoryId}`;
  return (
    <section className="an-section">
      <h3>Data pabrik</h3>
      <div><Segmented<Tab> label="Data pabrik" value={tab} onChange={setTab}
        options={[['notes', 'Nota'], ['production', 'Laporan produksi'], ['profit', 'Margin']]} /></div>
      {tab === 'notes' && <Notes token={token} base={base} onClosed={onClosed} />}
      {tab === 'production' && <Raw token={token} path={`${base}/production-report`} name="production" onClosed={onClosed} />}
      {tab === 'profit' && <Raw token={token} path={`${base}/profit-report`} name="profit" onClosed={onClosed} />}
    </section>
  );
}

function useClosed(error: unknown, onClosed: () => void) {
  useEffect(() => { if (isSupportClosed(error)) onClosed(); }, [error, onClosed]);
}

function Notes({ token, base, onClosed }: { token: string; base: string; onClosed: () => void }) {
  const [status, setStatus] = useState('VALIDATED');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const list = useQuery({
    queryKey: ['support-notes', base, status, page, token],
    queryFn: () => platformGet<{ items: SupportNote[]; page: number; page_size: number }>(`${base}/notes`, token, { status, page: String(page) }),
    ...PARTNER,
  });
  useClosed(list.error, onClosed);
  if (open) return <NoteDetail token={token} base={base} id={open} onBack={() => setOpen(null)} onClosed={onClosed} />;
  return (
    <div className="an-section">
      <div className="an-controls op-filters">
        <label>Status <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          {NOTE_STATUS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select></label>
      </div>
      {list.isPending ? <SkeletonRows rows={4} /> : list.isError ? <p className="op-error" role="alert">{message(list.error)}</p> : (
        <>
          <DataTable<SupportNote>
            rows={list.data.items}
            csvName="support-nota.csv"
            empty="Tidak ada nota."
            emptyIcon={FileText}
            columns={[
              { id: 'received', header: 'Diterima', accessorFn: (n) => n.received_at, cell: (c) => fmtDate(c.getValue<string>()) },
              { id: 'type', header: 'Jenis', accessorFn: (n) => n.document_type },
              { id: 'sender', header: 'Pengirim', accessorFn: (n) => n.sender_name ?? '' },
              { id: 'version', header: 'Revisi', accessorFn: (n) => n.version },
              { id: 'issues', header: 'Catatan AI', accessorFn: (n) => n.issue_count },
              { id: 'open', header: '', accessorFn: (n) => n.id, enableSorting: false,
                cell: (c) => <Button size="sm" variant="ghost" onClick={() => setOpen(c.row.original.id)}>Buka</Button> },
            ]}
          />
          <div className="op-pager">
            <Button size="sm" variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Sebelumnya</Button>
            <span>Halaman {page}</span>
            <Button size="sm" variant="secondary" disabled={list.data.items.length < list.data.page_size} onClick={() => setPage(page + 1)}>Berikutnya</Button>
          </div>
        </>
      )}
    </div>
  );
}

function NoteDetail({ token, base, id, onBack, onClosed }: { token: string; base: string; id: string; onBack: () => void; onClosed: () => void }) {
  const detail = useQuery({
    queryKey: ['support-note', base, id, token],
    queryFn: () => platformGet<SupportNoteDetail>(`${base}/notes/${id}`, token),
    ...PARTNER,
  });
  useClosed(detail.error, onClosed);
  const d = detail.data;
  return (
    <div className="an-section">
      <div><Button size="sm" variant="ghost" onClick={onBack}>← Daftar nota</Button></div>
      {detail.isPending ? <SkeletonRows rows={4} /> : detail.isError ? <p className="op-error" role="alert">{message(detail.error)}</p> : (
        <Card title={`${d!.document_type} · revisi ${d!.version} · ${d!.status}`}>
          <div className="an-section">
            <h3>Isi nota</h3>
            <pre className="op-pre">{JSON.stringify(d!.extraction, null, 2)}</pre>
            <h3>Revisi dan foto</h3>
            {d!.revisions.map((r) => (
              <figure key={r.id} style={{ margin: 0 }}>
                {r.media_asset_id && <SupportPhoto token={token} url={`${base}/notes/${id}/assets/${r.media_asset_id}`} alt={`Foto revisi ${r.version}`} />}
                <figcaption className="op-muted">Revisi {r.version} · {fmtDate(r.created_at)}{r.confirmed_by ? ` · dikonfirmasi ${r.confirmed_by}` : ''}</figcaption>
              </figure>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

// Fetched with the bearer token; the object URL is released when the photo leaves the screen.
function SupportPhoto({ token, url, alt }: { token: string; url: string; alt: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let objectUrl: string | null = null, live = true;
    fetch(`${import.meta.env.VITE_API_BASE_URL}${url}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new PlatformAccessError(res.status);
        objectUrl = URL.createObjectURL(await res.blob());
        if (live) setSrc(objectUrl); else URL.revokeObjectURL(objectUrl);
      })
      .catch((err) => { if (live) setError(message(err)); });
    return () => { live = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [token, url]);
  if (error) return <p className="op-error" role="alert">{error}</p>;
  return src ? <img src={src} alt={alt} style={{ maxWidth: '100%', maxHeight: 480, borderRadius: 10 }} /> : <p className="op-muted">Memuat foto…</p>;
}

function Raw({ token, path, name, onClosed }: { token: string; path: string; name: string; onClosed: () => void }) {
  const report = useQuery({ queryKey: ['support-report', path, token], queryFn: () => platformGet<unknown>(path, token), ...PARTNER });
  useClosed(report.error, onClosed);
  if (report.isPending) return <SkeletonRows rows={4} />;
  if (report.isError) return <p className="op-error" role="alert">{message(report.error)}</p>;
  return <pre className="op-pre" aria-label={name}>{JSON.stringify(report.data, null, 2)}</pre>;
}
