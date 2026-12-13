import { useId, useState } from 'react';
import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { email, validate } from './validators';
import type { Rule } from './validators';
import './Field.css';

export function Field({ label, hint, error, valid, children, htmlFor, hintId }: {
  label: string; hint?: string; error?: string | null; valid?: boolean; children: ReactNode; htmlFor?: string; hintId?: string;
}) {
  const state = error ? 'is-bad' : valid ? 'is-ok' : '';
  const msg = error ?? hint;
  return (
    <div className={`ui-field ${state}`}>
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      <div className="ui-field-hint" id={hintId}>{msg}</div>
    </div>
  );
}

type Common = { label: string; hint?: string; rules?: Rule[]; showErrors?: boolean; value: string; onChange: (v: string) => void };

function useFieldState(c: Common, isEmail?: boolean, input: { id?: string; 'aria-describedby'?: string; onBlur?: (e: any) => void } = {}) {
  const auto = useId();
  const id = input.id ?? auto;
  const [touched, setTouched] = useState(false);
  const err = validate(c.value, c.rules ?? []);
  const error = touched || c.showErrors ? err : null;
  const valid = !error && touched && !!c.value && !!isEmail && validate(c.value, [email]) === null;
  const hint = valid ? 'Format email benar.' : c.hint;
  const aria = { id, 'aria-invalid': error ? true : undefined, 'aria-describedby': [input['aria-describedby'], `${id}-h`].filter(Boolean).join(' '), onBlur: (e: unknown) => { setTouched(true); input.onBlur?.(e); } } as const;
  return { id, error, valid, hint, aria };
}

export function TextField({ label, hint, rules, showErrors, value, onChange, type, ...input }: Common & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const f = useFieldState({ label, hint, rules, showErrors, value, onChange }, type === 'email', input);
  return (
    <Field label={label} hint={f.hint} error={f.error} valid={f.valid} htmlFor={f.id} hintId={`${f.id}-h`}>
      <input {...input} {...f.aria} type={type} value={value} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

export function TextAreaField({ label, hint, rules, showErrors, value, onChange, ...input }: Common & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'>) {
  const f = useFieldState({ label, hint, rules, showErrors, value, onChange }, false, input);
  return (
    <Field label={label} hint={f.hint} error={f.error} htmlFor={f.id} hintId={`${f.id}-h`}>
      <textarea {...input} {...f.aria} value={value} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

export function SelectField({ label, hint, rules, showErrors, value, onChange, children, ...input }: Common & Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange'>) {
  const f = useFieldState({ label, hint, rules, showErrors, value, onChange }, false, input);
  return (
    <Field label={label} hint={f.hint} error={f.error} htmlFor={f.id} hintId={`${f.id}-h`}>
      <select {...input} {...f.aria} value={value} onChange={(e) => onChange(e.target.value)}>{children}</select>
    </Field>
  );
}
