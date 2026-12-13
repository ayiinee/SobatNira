// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Stat } from './Stat';

afterEach(cleanup);
const fmt = (n: number) => `Rp ${n}`;

describe('Stat', () => {
  it('null shows dash', () => {
    render(<Stat label="MRR" value={null} format={fmt} />);
    expect(screen.getByText('—')).toBeTruthy();
  });
  it('zero shows formatted 0', () => {
    render(<Stat label="MRR" value={0} format={fmt} />);
    expect(screen.getByText('Rp 0')).toBeTruthy();
  });
});

describe('Stat fractions', () => {
  it('keeps fractional value in the final frame', async () => {
    render(<Stat label="Rasio" value={0.984} format={(n) => `${(n * 100).toFixed(1)}%`} />);
    await waitFor(() => expect(screen.getByText('98.4%')).toBeTruthy(), { timeout: 2000 });
  });
});

describe('Stat count-up', () => {
  it('does not round intermediate frames of a fractional target', async () => {
    const seen: number[] = [];
    render(<Stat label="Rasio" value={0.984} format={(n) => { seen.push(n); return `${(n * 100).toFixed(1)}%`; }} />);
    await waitFor(() => expect(screen.getByText('98.4%')).toBeTruthy(), { timeout: 2000 });
    expect(seen).not.toContain(1);
    expect(seen.some((n) => n > 0 && n < 0.984)).toBe(true);
  });
});

describe('Stat tip', () => {
  it('is keyboard-focusable when it has a tip and no link', () => {
    render(<Stat label="MRR" value={1} format={fmt} tip="Definisi" />);
    expect(screen.getByText('MRR').closest('.ui-stat')!.getAttribute('tabindex')).toBe('0');
  });
});
