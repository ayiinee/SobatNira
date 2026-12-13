// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, useInfiniteQuery } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCached } from './useCached';

afterEach(cleanup);

describe('useCached', () => {
  it('adds no observer to an infinite query key and leaves its refetch intact', async () => {
    const qc = new QueryClient();
    const key = ['tenants', 'tok'];
    const queryFn = vi.fn().mockResolvedValue({ items: [{ id: 'a' }], nextCursor: null });
    function Owner() {
      useInfiniteQuery({ queryKey: key, initialPageParam: undefined as string | undefined, queryFn, getNextPageParam: () => undefined });
      return null;
    }
    function Reader() {
      const d = useCached<{ pages: unknown[] }>(key);
      return <p>{d ? `pages:${d.pages.length}` : 'none'}</p>;
    }
    render(<QueryClientProvider client={qc}><Owner /><Reader /></QueryClientProvider>);
    await screen.findByText('pages:1');
    expect(qc.getQueryCache().find({ queryKey: key })!.getObserversCount()).toBe(1);
    await qc.invalidateQueries({ queryKey: ['tenants'] });
    await waitFor(() => expect(queryFn).toHaveBeenCalledTimes(2));
    expect(qc.getQueryState(key)!.status).toBe('success');
  });
});
