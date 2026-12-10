import { useEffect, useRef, useState } from 'react';
import { apiErrorMessage } from '../api/client';

export interface DialogField { name: string; label: string; type?: 'text' | 'email' | 'date' | 'select'; options?: [string, string][]; initial?: string; }

export interface DialogAction {
  title: string; confirmLabel: string; reasonRequired: boolean; fields?: DialogField[];
  run: (values: Record<string, string>, reason: string, key: string) => Promise<void>;
}

interface Props {
  title: string;
  confirmLabel: string;
  reasonRequired: boolean;
  fields?: DialogField[];
  onSubmit: (values: Record<string, string>, reason: string, key: string) => Promise<void>;
  onClose: () => void;
}

// Mounted only while open: one Idempotency-Key per open, reused on retry after a failure.
export function ActionDialog({ title, confirmLabel, reasonRequired, fields = [], onSubmit, onClose }: Props) {
  const key = useRef(crypto.randomUUID());
  const [values, setValues] = useState<Record<string, string>>(
    () => Object.fromEntries(fields.map((f) => [f.name, f.initial ?? (f.type === 'select' ? f.options?.[0][0] ?? '' : '')])),
  );
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal?.(); }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try { await onSubmit(values, reason.trim(), key.current); onClose(); }
    catch (err) { setError(err); setBusy(false); }
  };
  return (
    <dialog ref={ref} aria-label={title} onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }}>
      <form onSubmit={submit}>
        <h3>{title}</h3>
        {fields.map((f) => (
          <p key={f.name}><label>{f.label}{' '}
            {f.type === 'select' ? (
              <select value={values[f.name]} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}>
                {f.options?.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            ) : (
              <input type={f.type ?? 'text'} required value={values[f.name]} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} />
            )}
          </label></p>
        ))}
        <p><label>Alasan{reasonRequired ? '' : ' (opsional)'}{' '}
          <input required={reasonRequired} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label></p>
        {error != null && <p role="alert">{apiErrorMessage(error)}</p>}
        <button type="submit" disabled={busy}>{confirmLabel}</button>{' '}
        <button type="button" onClick={onClose} disabled={busy}>Batal</button>
      </form>
    </dialog>
  );
}
