// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Topbar } from './Topbar';

afterEach(cleanup);

describe('Topbar', () => {
  it('marks the last crumb as the current page even with a link', () => {
    render(<Topbar crumbs={[{ label: 'Tenant', href: '#/tenants' }]} search={null} />);
    expect(screen.getByText('Tenant').getAttribute('aria-current')).toBe('page');
  });
});
