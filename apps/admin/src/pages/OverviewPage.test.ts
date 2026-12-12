import { describe, expect, it } from 'vitest';
import type { Overview } from '../api/types';
import { minFromMonth } from '../lib/month';
import { DEFINITIONS, formatRatio, overviewLinks } from './revenue-definitions';

describe('overview helpers', () => {
  it('formats ratios', () => {
    expect(formatRatio(0.75)).toBe('75,0%');
    expect(formatRatio(null)).toBe('—');
  });
  it('links cards with the overview period', () => {
    const o = { month: '2025-02', from: '2025-02-01', to: '2025-02-28' } as Overview;
    expect(overviewLinks(o)).toEqual({
      adoption: '#/adoption?from=2025-02-01&to=2025-02-28',
      aiQuality: '#/ai-quality?from=2025-02-01&to=2025-02-28',
      costs: '#/costs?month=2025-02',
      quota: '#/quota?month=2025-02',
      revenue: '#/revenue?from=2025-02&to=2025-02',
    });
  });
  it('defines every metric', () => {
    for (const v of Object.values(DEFINITIONS)) expect(v.length).toBeGreaterThan(0);
    expect(Object.keys(DEFINITIONS)).toHaveLength(5);
    expect(DEFINITIONS.nrr).toContain('bulan sebelumnya');
  });
});

describe('minFromMonth', () => {
  it('limits the range to 24 months and 2024-01', () => {
    expect(minFromMonth('2026-12')).toBe('2025-01');
    expect(minFromMonth('2024-06')).toBe('2024-01');
  });
});
