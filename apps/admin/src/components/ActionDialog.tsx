import * as Dialog from '@radix-ui/react-dialog';
import { Check } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { apiErrorMessage } from '../api/client';
import { Button, SelectField, TextAreaField, TextField, email, maxLength, required, useToast, validate } from '../ui';
import type { Rule } from '../ui';
import { dialogSteps } from './dialog-steps';
import './ActionDialog.css';

export interface DialogField { name: string; label: string; type?: 'text' | 'email' | 'date' | 'select'; options?: [string, string][]; initial?: string; rules?: Rule[]; }

export interface DialogAction {
  title: string; confirmLabel: string; reasonRequired: boolean; fields?: DialogField[]; successMessage?: string;
  run: (values: Record<string, string>, reason: string, key: string) => Promise<void>;
}

interface Props {
  title: string;
  confirmLabel: string;
  reasonRequired: boolean;
  fields?: DialogField[];
  successMessage?: string;
  onSubmit: (values: Record<string, string>, reason: string, key: string) => Promise<void>;
  onClose: () => void;
}

const fieldRules = (f: DialogField): Rule[] => f.rules ?? (f.type === 'select' ? [] : f.type === 'email' ? [required(), email] : [required()]);

const STEP_LABEL = { fields: 'Isi data', review: 'Periksa' };

function Stepper({ steps, current }: { steps: ('fields' | 'review')[]; current: number }) {
  return (
    <ol className="ad-steps" aria-label="Langkah">
      {steps.map((st, i) => (
        <li key={i} className={i < current ? 'is-done' : i === current ? 'is-current' : ''} aria-current={i === current ? 'step' : undefined}>
          <span className="ad-dot">{i < current ? <Check size={14} aria-label="Selesai" /> : i + 1}</span>
          <span className="ad-label">{STEP_LABEL[st]}</span>
          {i < steps.length - 1 && <span className="ad-line"><motion.span className="ad-line-fill" initial={false} animate={{ scaleX: i < current ? 1 : 0 }} transition={{ duration: 0.3 }} /></span>}
        </li>
      ))}
    </ol>
  );
}

// Mounted only while open: one Idempotency-Key per open, reused on retry after a failure.
export function ActionDialog({ title, confirmLabel, reasonRequired, fields = [], successMessage, onSubmit, onClose }: Props) {
  const key = useRef(crypto.randomUUID());
  const toast = useToast();
  const message = successMessage ?? `${confirmLabel} berhasil.`;
  const steps = dialogSteps({ fields: fields.length, reasonRequired });
  const [values, setValues] = useState<Record<string, string>>(
    () => Object.fromEntries(fields.map((f) => [f.name, f.initial ?? (f.type === 'select' ? f.options?.[0][0] ?? '' : '')])),
  );
  const [reason, setReason] = useState('');
  const [step, setStep] = useState(0);
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const finish = useRef(() => {});
  finish.current = () => { toast.success(message); onClose(); };
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => finish.current(), 1100);
    return () => clearTimeout(t);
  }, [done]);

  const reasonRules: Rule[] = [...(reasonRequired ? [required()] : []), maxLength(1000)];
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (steps[step] === 'fields') {
      if (fields.some((f) => validate(values[f.name], fieldRules(f)))) { setShowErrors(true); return; }
      setShowErrors(false); setStep(step + 1); return;
    }
    if (validate(reason, reasonRules)) { setShowErrors(true); return; }
    setBusy(true); setError(null);
    try { await onSubmit(values, reason.trim(), key.current); setDone(true); }
    catch (err) { setError(err); }
    finally { setBusy(false); }
  };
  const display = (f: DialogField) => (f.type === 'select' ? f.options?.find(([v]) => v === values[f.name])?.[1] : values[f.name]) ?? '';

  return (
    <Dialog.Root open onOpenChange={(o) => { if (!o && !busy && !done) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="ad-scrim" />
        <div className="ad-center">
          <Dialog.Content asChild aria-describedby={undefined} onEscapeKeyDown={(e) => { if (busy) e.preventDefault(); }} onInteractOutside={(e) => { if (busy) e.preventDefault(); }}>
            <motion.div className="ad-card" initial={{ opacity: 0, scale: 0.96, y: 8 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={{ type: 'spring', stiffness: 420, damping: 32 }}>
              {done ? (
                <div className="ad-success" role="status">
                  <Dialog.Title className="ad-sr">{title}</Dialog.Title>
                  <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden>
                    <circle cx="28" cy="28" r="26" fill="none" stroke="var(--ok)" strokeWidth="3" />
                    <motion.path d="M17 29l8 8 14-16" fill="none" stroke="var(--ok)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.6 }} />
                  </svg>
                  <p>{message}</p>
                </div>
              ) : (
                <form onSubmit={submit} noValidate>
                  <Dialog.Title className="ad-title">{title}</Dialog.Title>
                  {steps.length > 1 && <Stepper steps={steps} current={step} />}
                  {steps[step] === 'fields' ? fields.map((f) => {
                    const common = { label: f.label, value: values[f.name], showErrors, onChange: (v: string) => setValues({ ...values, [f.name]: v }) };
                    return f.type === 'select' ? (
                      <SelectField key={f.name} {...common} rules={f.rules}>
                        {f.options?.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </SelectField>
                    ) : <TextField key={f.name} {...common} type={f.type ?? 'text'} rules={fieldRules(f)} />;
                  }) : (
                    <>
                      {fields.length > 0 && (
                        <dl className="ad-summary">
                          {fields.map((f) => <div key={f.name}><dt>{f.label}</dt><dd>{display(f)}</dd></div>)}
                        </dl>
                      )}
                      <TextAreaField label={`Alasan${reasonRequired ? '' : ' (opsional)'}`} value={reason} onChange={setReason} rules={reasonRules} showErrors={showErrors} maxLength={1000} rows={3} />
                      {error != null && <p className="ad-error" role="alert">{apiErrorMessage(error)}</p>}
                    </>
                  )}
                  <div className="ad-actions">
                    {step > 0
                      ? <Button key="back" variant="ghost" disabled={busy} onClick={() => { setStep(step - 1); setError(null); setShowErrors(false); }}>Kembali</Button>
                      : <Button key="cancel" variant="ghost" disabled={busy} onClick={onClose}>Batal</Button>}
                    {steps[step] === 'fields'
                      ? <Button key="next" type="submit">Lanjut</Button>
                      : <Button key="confirm" type="submit" loading={busy}>{confirmLabel}</Button>}
                  </div>
                </form>
              )}
            </motion.div>
          </Dialog.Content>
        </div>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
