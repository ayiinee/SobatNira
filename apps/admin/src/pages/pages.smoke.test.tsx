// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { previewResponse } from '../preview/fixtures';
import { ToastProvider } from '../ui';
import { AdoptionPage } from './AdoptionPage';
import { AiQualityPage } from './AiQualityPage';
import { CostsPage } from './CostsPage';
import { OverviewPage } from './OverviewPage';
import { RevenuePage } from './RevenuePage';
import { UsagePage } from './UsagePage';

vi.mock('echarts', () => ({ init: () => ({ setOption() {}, dispose() {}, resize() {} }) }));
afterEach(cleanup);

// Answers every platform request from the preview fixtures, without the preview delay.
export function renderWithApp(ui: ReactElement) {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    return Response.json(previewResponse((init?.method ?? 'GET') as 'GET', url.slice(url.indexOf('/platform')), body));
  }) as typeof fetch;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><ToastProvider>{ui}</ToastProvider></QueryClientProvider>);
}

const PAGES: [string, (p: { token: string }) => ReactElement][] = [
  ['Overview', OverviewPage], ['Pendapatan', RevenuePage], ['Adopsi', AdoptionPage],
  ['Kualitas AI', AiQualityPage], ['Pemakaian', UsagePage], ['Biaya', CostsPage],
];

describe('analytics pages', () => {
  it.each(PAGES)('%s renders its data without alerts', async (title, Page) => {
    const { container } = renderWithApp(<Page token="preview" />);
    expect(await screen.findByRole('heading', { name: title, level: 2 })).toBeTruthy();
    await waitFor(() => expect(container.querySelector('.ui-stat')).not.toBeNull());
    await waitFor(() => expect(container.querySelector('[role="status"][aria-label="Memuat"]')).toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('cost rate form', () => {
  it('validates the rate, then saves with a toast', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderWithApp(<CostsPage token="preview" />);
    const save = await screen.findByRole('button', { name: 'Simpan tarif' });
    fireEvent.change(screen.getByLabelText('Tarif per unit (Rp)'), { target: { value: '-1' } });
    fireEvent.click(save);
    expect(await screen.findByText('Harus angka ≥ 0')).toBeTruthy();
    expect(screen.getByText('Wajib diisi.')).toBeTruthy(); // reason
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Tarif per unit (Rp)'), { target: { value: '0,5' } });
    fireEvent.change(screen.getByLabelText('Alasan'), { target: { value: 'Tarif vendor baru' } });
    fireEvent.click(save);
    expect(await screen.findByText('Tarif disimpan')).toBeTruthy();
    expect(confirm).toHaveBeenCalledOnce();
    confirm.mockRestore();
  });
});
