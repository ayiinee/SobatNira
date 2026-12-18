// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { CommandPalette } from './CommandPalette';

beforeAll(() => {
  // cmdk needs these in jsdom
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  Element.prototype.scrollIntoView ??= () => {};
});
afterEach(() => { cleanup(); location.hash = ''; });

describe('CommandPalette', () => {
  it('opens with Ctrl+K, filters tenants, Enter navigates, hides ungranted modules', async () => {
    const user = userEvent.setup();
    render(<CommandPalette modules={['tenants']} tenants={[{ id: 't1', name: 'PG Makmur' }]} />);
    await user.keyboard('{Control>}k{/Control}');
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(screen.queryByText('Pendapatan')).toBeNull();
    await user.keyboard('makmur');
    expect(await screen.findByText('PG Makmur')).toBeTruthy();
    await user.keyboard('{Enter}');
    expect(location.hash).toBe('#/tenants/t1');
  });

  it('ignores Ctrl+K while another dialog is open', async () => {
    const user = userEvent.setup();
    render(<CommandPalette modules={['tenants']} />);
    const other = document.body.appendChild(document.createElement('div'));
    other.setAttribute('role', 'dialog');
    await user.keyboard('{Control>}k{/Control}');
    expect(screen.queryByPlaceholderText(/Cari halaman/)).toBeNull();
    other.remove();
  });
});
