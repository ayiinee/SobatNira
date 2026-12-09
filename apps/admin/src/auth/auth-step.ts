export type AuthStep = 'login' | 'enroll-mfa' | 'verify-mfa' | 'ready';
export type AuthLevel = 'aal1' | 'aal2' | null;

export function nextAuthStep(input: {
  hasSession: boolean;
  currentLevel: AuthLevel;
  nextLevel: AuthLevel;
}): AuthStep {
  if (!input.hasSession) return 'login';
  if (input.currentLevel === 'aal2') return 'ready';
  return input.nextLevel === 'aal2' ? 'verify-mfa' : 'enroll-mfa';
}
