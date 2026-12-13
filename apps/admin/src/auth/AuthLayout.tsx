import type { ReactNode } from 'react';
import './AuthLayout.css';

type Step = 'login' | 'enroll-mfa' | 'verify-mfa';

export function AuthLayout({ step, hasEnroll, children }: { step: Step; hasEnroll: boolean; children: ReactNode }) {
  const steps = hasEnroll ? ['Masuk', 'Pasang autentikator', 'Verifikasi'] : ['Masuk', 'Verifikasi'];
  const current = step === 'login' ? 0 : step === 'enroll-mfa' ? 1 : steps.length - 1;
  return (
    <div className="auth">
      <aside className="auth-brand">
        <img src="/art/hero-cane.png" alt="" />
        <div className="auth-brand-tint" />
        <div className="auth-brand-copy">
          <strong>SobatNira</strong>
          <p>Pantau pilot SobatNira dari satu tempat.</p>
        </div>
      </aside>
      <main className="auth-main">
        <div className="auth-card">
          <ol className="auth-steps" aria-label="Langkah masuk">
            {steps.map((s, i) => (
              <li key={s} className={i === current ? 'is-current' : i < current ? 'is-done' : ''} aria-current={i === current ? 'step' : undefined}>
                <span>{i + 1}</span>{s}
              </li>
            ))}
          </ol>
          {children}
        </div>
      </main>
    </div>
  );
}
