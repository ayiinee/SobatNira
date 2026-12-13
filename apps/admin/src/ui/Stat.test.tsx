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
