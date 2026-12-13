// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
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
