import type { SupabaseClient } from '@supabase/supabase-js';

const ok = { data: {}, error: null };
const bad = { data: null, error: new Error('Kode salah') };
const qr = 'data:image/svg+xml;utf8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9" shape-rendering="crispEdges"><rect width="9" height="9" fill="#fff"/>'
  + '<path d="M0 0h3v3H0zM6 0h3v3H6zM0 6h3v3H0zM4 1h1v2H4zM4 4h2v1H4zM1 4h2v1H1zM7 4h1v2H7zM4 7h2v1H4zM6 6h1v1H6z" fill="#14231C"/></svg>',
);
const code = (c: string) => (c === '123456' ? ok : bad);

// Just the auth surface the login/MFA pages and App touch; accepted code is 123456.
export function previewAuthClient(): SupabaseClient {
  return {
    auth: {
      signInWithPassword: async () => ok,
      signOut: async () => ({ error: null }),
      getSession: async () => ({ data: { session: null }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      mfa: {
        listFactors: async () => ({ data: { all: [], totp: [{ id: 'preview-factor' }] }, error: null }),
        unenroll: async () => ok,
        enroll: async () => ({ data: { id: 'preview-factor', totp: { qr_code: qr, secret: 'PREVIEWSECRET234' } }, error: null }),
        challengeAndVerify: async ({ code: c }: { code: string }) => code(c),
      },
    },
  } as unknown as SupabaseClient;
}
