// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../ui';
import { ActionDialog } from './ActionDialog';

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const setup = (props: Partial<React.ComponentProps<typeof ActionDialog>> = {}) => {
  const onSubmit = props.onSubmit ?? vi.fn().mockResolvedValue(undefined);
  const onClose = vi.fn();
  render(<ToastProvider><ActionDialog title="Tangguhkan" confirmLabel="Tangguhkan" reasonRequired={false} onSubmit={onSubmit} onClose={onClose} {...props} /></ToastProvider>);
  return { onSubmit: onSubmit as ReturnType<typeof vi.fn>, onClose };
};

describe('ActionDialog', () => {
  it('retries with the same Idempotency-Key and stays open after a failure', async () => {
    const onSubmit = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(undefined);
    const { onClose } = setup({ onSubmit });
    fireEvent.click(screen.getByRole('button', { name: 'Tangguhkan' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Tangguhkan' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    expect(onSubmit.mock.calls[0][2]).toBe(onSubmit.mock.calls[1][2]);
  });

  it('blocks an empty required reason', async () => {
    const { onSubmit } = setup({ reasonRequired: true });
    fireEvent.click(screen.getByRole('button', { name: 'Tangguhkan' }));
    expect(await screen.findByText('Wajib diisi.')).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('does not advance past an empty field', async () => {
    setup({ fields: [{ name: 'email', label: 'Email' }] });
    fireEvent.click(screen.getByRole('button', { name: 'Lanjut' }));
    expect(await screen.findByText('Wajib diisi.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Lanjut' })).toBeTruthy();
  });

  it('blocks a malformed email field', async () => {
    setup({ fields: [{ name: 'email', label: 'Email', type: 'email', initial: 'abc' }] });
    fireEvent.click(screen.getByRole('button', { name: 'Lanjut' }));
    expect(await screen.findByText(/Email belum lengkap/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Lanjut' })).toBeTruthy();
  });

  it('shows step labels only for multi-step dialogs', () => {
    setup({ fields: [{ name: 'n', label: 'Nama' }] });
    expect(screen.getByText('Isi data')).toBeTruthy();
    expect(screen.getByText('Periksa')).toBeTruthy();
  });

  it('shows success then closes after 1100 ms', async () => {
    const { onClose } = setup({ successMessage: 'Tenant ditangguhkan.' });
    fireEvent.click(screen.getByRole('button', { name: 'Tangguhkan' }));
    expect(await screen.findByText('Tenant ditangguhkan.')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1200); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
