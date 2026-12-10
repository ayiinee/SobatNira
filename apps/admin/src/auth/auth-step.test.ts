import { describe, expect, it } from 'vitest';
import { nextAuthStep } from './auth-step';

describe('nextAuthStep', () => {
  it('login tanpa sesi', () => {
    expect(nextAuthStep({ hasSession: false, currentLevel: null, nextLevel: null })).toBe('login');
  });
  it('daftar MFA bila belum ada faktor', () => {
    expect(nextAuthStep({ hasSession: true, currentLevel: 'aal1', nextLevel: 'aal1' })).toBe('enroll-mfa');
  });
  it('verifikasi MFA bila faktor sudah ada', () => {
    expect(nextAuthStep({ hasSession: true, currentLevel: 'aal1', nextLevel: 'aal2' })).toBe('verify-mfa');
  });
  it('siap bila aal2', () => {
    expect(nextAuthStep({ hasSession: true, currentLevel: 'aal2', nextLevel: 'aal2' })).toBe('ready');
  });
});
