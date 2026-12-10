import { expect, test } from 'vitest';
import { fmtDate, fmtNumber, fmtPercent, share } from './format';

test('format helpers show a dash for missing values', () => {
  expect(fmtPercent(null)).toBe('—');
  expect(fmtPercent(0.3333)).toBe('33,3%');
  expect(fmtNumber(null)).toBe('—');
  expect(fmtNumber(1234)).toBe('1.234');
  expect(fmtDate(null)).toBe('—');
  expect(fmtDate('2026-11-01T17:30:00Z')).toMatch(/02\/11\/2026.*00[.:]30/); // Jakarta day, not UTC
});

test('share helper returns null when denominator is zero', () => {
  expect(share(0, 0)).toBeNull();
  expect(share(1, 4)).toBe(0.25);
});
