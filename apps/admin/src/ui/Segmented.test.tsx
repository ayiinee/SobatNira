// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Segmented } from './Segmented';

afterEach(cleanup);

describe('Segmented', () => {
  it('is a group of toggle buttons with aria-pressed', () => {
    const onChange = vi.fn();
    render(<Segmented label="Tampilan" value="a" onChange={onChange} options={[['a', 'A'], ['b', 'B']]} />);
    expect(screen.getByRole('group', { name: 'Tampilan' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'A' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'B' }));
    expect(onChange).toHaveBeenCalledWith('b');
  });
});
