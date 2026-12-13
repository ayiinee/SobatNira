import { useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

// Passive read of data other pages already fetched: no observer, so it never fetches or touches the owner's query options.
export function useCached<T>(key: unknown[]): T | undefined {
  const qc = useQueryClient();
  return useSyncExternalStore(
    (cb) => qc.getQueryCache().subscribe(cb),
    () => qc.getQueryData<T>(key),
  );
}
