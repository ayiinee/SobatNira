import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { apiErrorMessage, platformGet, platformSend } from '../api/client';
import { PlatformAccessError } from '../api/platform';
import type { SupportNote, SupportNoteDetail, SupportStatus } from '../api/types';
import { ActionDialog } from '../components/ActionDialog';
import { DataTable } from '../components/DataTable';
import { fmtDate } from '../lib/format';
import { routeHref } from '../routes';

export const SUPPORT_CLOSED = 'Izin akses support tidak aktif.';
export const isSupportClosed = (err: unknown) => err instanceof PlatformAccessError && err.status === 403;
const message = (err: unknown) => (isSupportClosed(err) ? SUPPORT_CLOSED : apiErrorMessage(err));
const REQUEST_STATUS = { PENDING: 'Menunggu owner', APPROVED: 'Disetujui', REJECTED: 'Ditolak', EXPIRED: 'Kedaluwarsa' } as const;
const NOTE_STATUS = [['VALIDATED', 'Sudah disahkan'], ['PENDING_VALIDATION', 'Menunggu admin'],
  ['RETURNED_FOR_CORRECTION', 'Dikembalikan'], ['MANUAL_REVIEW_REQUIRED', 'Perlu input manual']] as const;
// Partner data must not outlive the grant in the browser: never cached, refetched on every mount.
const PARTNER = { gcTime: 0, staleTime: 0, retry: false } as const;

export function SupportPage({ token, factoryId }: { token: string; factoryId: string }) {
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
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
      <p><a href={routeHref({ name: 'tenants' })}>← Daftar tenant</a></p>
      <h2>Akses support{s?.factoryName ? `: ${s.factoryName}` : ''}</h2>
      {s?.tenantName && <p className="muted">{s.tenantName}</p>}
      <p className="muted">Data pabrik hanya bisa dibaca selama owner memberi izin. Setiap pembukaan tercatat dan terlihat oleh owner.</p>
      {notice && <p role="status">{notice}</p>}
      {status.isPending ? <p>Memuat…</p> : status.isError ? <p role="alert">{apiErrorMessage(status.error)}</p> : (
        <>
          {s!.active
            ? <p>Izin aktif sampai <strong>{fmtDate(s!.active.expiresAt)}</strong>, diberikan oleh {s!.active.grantedBy ?? 'owner'}.</p>
            : <p>Belum ada izin aktif.</p>}
          {!s!.active && <p><button disabled={pending} onClick={() => setAsking(true)}>Minta akses ke owner</button>
            {pending && <span className="muted"> Permintaan masih menunggu jawaban owner.</span>}</p>}
          {s!.requests.length > 0 && (
            <DataTable
              rows={s!.requests}
              csvName="permintaan-support.csv"
              empty="Belum ada permintaan."
              columns={[
                { id: 'createdAt', header: 'Diminta', accessorFn: (r) => r.createdAt, cell: (c) => fmtDate(c.getValue<string>()) },
                { id: 'by', header: 'Oleh', accessorFn: (r) => r.requestedBy ?? '' },
                { id: 'reason', header: 'Alasan', accessorFn: (r) => r.reason },
                { id: 'status', header: 'Status', accessorFn: (r) => REQUEST_STATUS[r.status] },
              ]}
            />
          )}
          {s!.active && <SupportData token={token} factoryId={factoryId} onClosed={closed} />}
        </>
      )}
      {asking && (
        <ActionDialog
          title="Minta akses support" confirmLabel="Kirim permintaan" reasonRequired
          onClose={() => setAsking(false)}
          onSubmit={async (_v, reason, key) => {
            await platformSend('POST', `/platform/factories/${factoryId}/support-requests`, token, { reason }, { idempotencyKey: key });
            await Promise.all([closed(), qc.invalidateQueries({ queryKey: ['audit'] })]);
            setNotice('Permintaan terkirim. Owner bisa menyetujui atau menolaknya dari aplikasi dalam 72 jam.');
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
    <section>
      <nav aria-label="Data pabrik">
        {([['notes', 'Nota'], ['production', 'Laporan produksi'], ['profit', 'Margin']] as const).map(([t, label]) => (
          <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>{label}</button>
        ))}
      </nav>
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
    <div>
      <label>Status <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
        {NOTE_STATUS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select></label>
      {list.isPending ? <p>Memuat…</p> : list.isError ? <p role="alert">{message(list.error)}</p> : (
        <>
          <DataTable<SupportNote>
            rows={list.data.items}
            csvName="support-nota.csv"
            empty="Tidak ada nota."
            columns={[
              { id: 'received', header: 'Diterima', accessorFn: (n) => n.received_at, cell: (c) => fmtDate(c.getValue<string>()) },
              { id: 'type', header: 'Jenis', accessorFn: (n) => n.document_type },
              { id: 'sender', header: 'Pengirim', accessorFn: (n) => n.sender_name ?? '' },
              { id: 'version', header: 'Revisi', accessorFn: (n) => n.version },
              { id: 'issues', header: 'Catatan AI', accessorFn: (n) => n.issue_count },
              { id: 'open', header: '', accessorFn: (n) => n.id, enableSorting: false,
                cell: (c) => <button onClick={() => setOpen(c.row.original.id)}>Buka</button> },
            ]}
          />
          <p>
            <button disabled={page === 1} onClick={() => setPage(page - 1)}>Sebelumnya</button>{' '}
            Halaman {page}{' '}
            <button disabled={list.data.items.length < list.data.page_size} onClick={() => setPage(page + 1)}>Berikutnya</button>
          </p>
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
    <div>
      <p><button onClick={onBack}>← Daftar nota</button></p>
      {detail.isPending ? <p>Memuat…</p> : detail.isError ? <p role="alert">{message(detail.error)}</p> : (
        <>
          <h3>{d!.document_type} · revisi {d!.version} · {d!.status}</h3>
          <h4>Isi nota</h4>
          <pre>{JSON.stringify(d!.extraction, null, 2)}</pre>
          <h4>Revisi dan foto</h4>
          {d!.revisions.map((r) => (
            <figure key={r.id}>
              {r.media_asset_id && <SupportPhoto token={token} url={`${base}/notes/${id}/assets/${r.media_asset_id}`} alt={`Foto revisi ${r.version}`} />}
              <figcaption>Revisi {r.version} · {fmtDate(r.created_at)}{r.confirmed_by ? ` · dikonfirmasi ${r.confirmed_by}` : ''}</figcaption>
            </figure>
          ))}
        </>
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
  if (error) return <p role="alert">{error}</p>;
  return src ? <img src={src} alt={alt} style={{ maxWidth: '100%', maxHeight: 480 }} /> : <p>Memuat foto…</p>;
}

function Raw({ token, path, name, onClosed }: { token: string; path: string; name: string; onClosed: () => void }) {
  const report = useQuery({ queryKey: ['support-report', path, token], queryFn: () => platformGet<unknown>(path, token), ...PARTNER });
  useClosed(report.error, onClosed);
  if (report.isPending) return <p>Memuat…</p>;
  if (report.isError) return <p role="alert">{message(report.error)}</p>;
  return <pre aria-label={name}>{JSON.stringify(report.data, null, 2)}</pre>;
}
