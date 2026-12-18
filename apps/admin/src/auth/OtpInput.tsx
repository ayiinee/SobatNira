import { useEffect, useRef } from 'react';
import type { ClipboardEvent, KeyboardEvent } from 'react';
import { normalizeOtp } from './otp';
import './OtpInput.css';

type Props = { value: string; onChange(v: string): void; onComplete(code: string): void; invalid?: boolean; disabled?: boolean };

export function OtpInput({ value, onChange, onComplete, invalid, disabled }: Props) {
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  // Fast typing can fire several events before React re-renders, so track the freshest value here.
  const latest = useRef(value);
  latest.current = value;
  const focus = (i: number) => boxes.current[Math.min(Math.max(i, 0), 5)]?.focus();

  // Wrong code: clear the boxes and start over from the first one.
  useEffect(() => {
    if (!invalid) return;
    onChange('');
    focus(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invalid]);

  const commit = (next: string) => {
    latest.current = next;
    onChange(next);
    if (next.length === 6) onComplete(next);
  };

  function type(i: number, raw: string) {
    const digits = normalizeOtp(raw);
    if (!digits) return;
    // Autofill / IME can drop the whole code into one box: treat it like a paste.
    if (digits.length > 1) {
      commit(digits);
      focus(digits.length);
      return;
    }
    const cur = latest.current;
    const next = (cur.slice(0, i) + digits + cur.slice(i + 1)).slice(0, 6);
    commit(next);
    focus(i + 1);
  }

  function paste(e: ClipboardEvent) {
    e.preventDefault();
    const code = normalizeOtp(e.clipboardData.getData('text'));
    if (!code) return;
    commit(code);
    focus(code.length);
  }

  function key(i: number, e: KeyboardEvent<HTMLInputElement>) {
    const cur = latest.current;
    if (e.key === 'Backspace') {
      e.preventDefault();
      const at = cur[i] ? i : i - 1; // empty box: delete the previous digit and step back
      if (at < 0) return;
      latest.current = cur.slice(0, at) + cur.slice(at + 1);
      onChange(latest.current);
      focus(at);
    } else if (e.key === 'ArrowLeft') focus(i - 1);
    else if (e.key === 'ArrowRight') focus(i + 1);
  }

  return (
    <div className={`otp ${invalid ? 'is-bad' : ''}`} role="group" aria-label="Kode 6 digit">
      {Array.from({ length: 6 }, (_, i) => (
        <input
          key={i}
          ref={(el) => { boxes.current[i] = el; }}
          className="otp-box"
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          aria-label={`Digit ${i + 1} dari 6`}
          aria-invalid={invalid || undefined}
          value={value[i] ?? ''}
          disabled={disabled}
          onChange={(e) => type(i, e.target.value)}
          onKeyDown={(e) => key(i, e)}
          onPaste={paste}
          onFocus={(e) => e.target.select()}
        />
      ))}
    </div>
  );
}
