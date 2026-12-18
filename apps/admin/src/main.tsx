import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { PlatformAccessError } from './api/platform';
import { supabase } from './auth/supabase';
import { PREVIEW } from './preview/flag';
import './ui/tokens.css';
import './ui/base.css';

// An expired session (401) on any query ends the session.
const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (err) => {
      if (err instanceof PlatformAccessError && err.status === 401) void supabase.auth.signOut();
    },
  }),
});

// Dev-only: the import sits behind import.meta.env.DEV so production builds drop it.
if (import.meta.env.DEV && PREVIEW) {
  const { installPreview } = await import('./preview/install');
  installPreview();
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </MotionConfig>
  </StrictMode>,
);
