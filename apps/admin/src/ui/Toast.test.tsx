// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider, useToast } from './Toast';

afterEach(() => { cleanup(); vi.useRealTimers(); });

function Trigger() {
  const t = useToast();
  return <button onClick={() => t.success('Paket disimpan')}>go</button>;
}

describe('Toast', () => {
  it('shows then hides after 4000 ms', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<ToastProvider><Trigger /></ToastProvider>);
    act(() => screen.getByText('go').click());
    expect(screen.getByRole('status').textContent).toContain('Paket disimpan');
    await act(async () => { await vi.advanceTimersByTimeAsync(4500); });
    await waitFor(() => expect(screen.queryByText('Paket disimpan')).toBeNull());
  });
  it('throws outside provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Trigger />)).toThrow(/ToastProvider/);
    vi.restoreAllMocks();
  });
});
