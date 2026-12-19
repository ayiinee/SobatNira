// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadCsv } from '../lib/csv';
import { previewResponse } from '../preview/fixtures';
import { ToastProvider } from '../ui';
import { AdoptionPage } from './AdoptionPage';
import { AiQualityPage } from './AiQualityPage';
import { CostsPage } from './CostsPage';
import { OverviewPage } from './OverviewPage';
import { RevenuePage } from './RevenuePage';
import { UsagePage } from './UsagePage';
import { AuditPage } from './AuditPage';
import { InvoicesPage } from './InvoicesPage';
import { PlansPage } from './PlansPage';
import { QuotaPage } from './QuotaPage';
import { SettingsPage } from './SettingsPage';
import { SupportPage } from './SupportPage';
import { SystemPage } from './SystemPage';
import { TenantDetailPage } from './TenantDetailPage';
import { TenantsPage } from './TenantsPage';

vi.mock('../lib/csv', async (orig) => ({ ...(await orig<typeof import('../lib/csv')>()), downloadCsv: vi.fn() }));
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
    expect(await screen.findByRole('heading', { name: title, level: 1 })).toBeTruthy();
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

it('keeps an inline alert when saving a rate fails', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  renderWithApp(<CostsPage token="preview" />);
  const ok = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => (init?.method === 'PUT' ? new Response('{}', { status: 500 }) : ok(input, init))) as typeof fetch;
  const save = await screen.findByRole('button', { name: 'Simpan tarif' });
  fireEvent.change(screen.getByLabelText('Tarif per unit (Rp)'), { target: { value: '0,5' } });
  fireEvent.change(screen.getByLabelText('Alasan'), { target: { value: 'Tarif vendor baru' } });
  fireEvent.click(save);
  const alerts = await screen.findAllByRole('alert');
  expect(alerts.some((a) => a.tagName === 'P')).toBe(true);
});

it('quota billing dialog advances with an empty optional note', async () => {
  renderWithApp(<QuotaPage token="preview" />);
  const btns = await screen.findAllByRole('button', { name: 'Buat tagihan' });
  fireEvent.click(btns[0]);
  fireEvent.click(await screen.findByRole('button', { name: 'Lanjut' }));
  expect(await screen.findByLabelText('Alasan (opsional)')).toBeTruthy();
});

const ALL = ['tenants', 'users', 'plans', 'support-access'];
const OPS: [string, () => ReactElement][] = [
  ['Tenant & pabrik', () => <TenantsPage token="preview" modules={ALL} />],
  ['PG Sumber Manis', () => <TenantDetailPage token="preview" id="t1" modules={ALL} />],
  ['Akses support', () => <SupportPage token="preview" factoryId="f1" />],
  ['Paket', () => <PlansPage token="preview" />],
  ['Kuota', () => <QuotaPage token="preview" />],
  ['Tagihan', () => <InvoicesPage token="preview" />],
  ['Pengaturan', () => <SettingsPage token="preview" />],
  ['Status sistem', () => <SystemPage token="preview" />],
  ['Log audit', () => <AuditPage token="preview" />],
];

describe('operations pages', () => {
  it.each(OPS)('%s renders its data without alerts', async (title, page) => {
    const { container } = renderWithApp(page());
    expect(await screen.findByRole('heading', { name: title, level: 1 })).toBeTruthy();
    await waitFor(() => expect(container.querySelector('[role="status"][aria-label="Memuat"]')).toBeNull());
    expect(container.querySelector('.ui-ph')).not.toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('tenant detail exports factories and activity as CSV', async () => {
    renderWithApp(<TenantDetailPage token="preview" id="t1" modules={ALL} />);
    const factories = await screen.findByRole('button', { name: 'Ekspor CSV pabrik' });
    const activity = await screen.findByRole('button', { name: 'Ekspor CSV aktivitas' });
    await waitFor(() => expect((activity as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(factories);
    fireEvent.click(activity);
    const [[fName, fCsv], [aName, aCsv]] = vi.mocked(downloadCsv).mock.calls.slice(-2);
    expect(fName).toBe('pabrik-t1.csv');
    expect(fCsv.split('\r\n')[0]).toBe('Nama,Status,Nota sah terakhir,Aksi');
    expect(fCsv).toContain('Pabrik Sumber Manis 1,Aktif,');
    expect(aName).toBe('audit-t1.csv');
    expect(aCsv.split('\r\n')[0]).toBe('Waktu,Aktor,Aksi,Alasan');
  });

  it('disables the factory export when a tenant has no factories', async () => {
    const { id } = previewResponse('POST', '/platform/tenants', { name: 'PG Tanpa Pabrik' }) as { id: string };
    renderWithApp(<TenantDetailPage token="preview" id={id} modules={ALL} />);
    const btn = await screen.findByRole('button', { name: 'Ekspor CSV pabrik' });
    expect((btn as HTMLButtonElement).disabled).toBe(true);
  });

  it('tenant list shows factory activity and access sync', async () => {
    renderWithApp(<TenantsPage token="preview" modules={ALL} />);
    expect(await screen.findByText('2 akses tidak sinkron')).toBeTruthy();
    expect(screen.getAllByText('Akses sinkron').length).toBeGreaterThan(0);
    expect(screen.getAllByText('1 pabrik tidak aktif').length).toBeGreaterThan(0);
  });

  it('creating a tenant shows it in the list with a toast', async () => {
    renderWithApp(<TenantsPage token="preview" modules={ALL} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Tambah tenant' }));
    // POST /platform/tenants takes only a name (no owner email in the API).
    fireEvent.change(screen.getByLabelText('Nama tenant'), { target: { value: 'PG Uji Stepper' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lanjut' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Buat tenant' }));
    await waitFor(() => expect(document.querySelector('.ui-toast')?.textContent).toBe('Tenant dibuat.'), { timeout: 3000 });
    expect(screen.getByRole('cell', { name: 'PG Uji Stepper' })).toBeTruthy();
  });
});
