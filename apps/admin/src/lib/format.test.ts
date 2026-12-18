import { expect, test } from 'vitest';
import { fmtAgo, fmtMonth, fmtRupiah, fmtUnitRupiah, fmtDate, fmtNumber, fmtPercent, normalizeDecimal, share } from './format';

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

test('fmtMonth and fmtRupiah', () => {
  expect(fmtMonth('2026-11')).toBe('November 2026');
  expect(fmtRupiah('353.00').replace(/\s/g, '')).toBe('Rp353,00');
  expect(fmtRupiah(null)).toBe('—');
});

test('fmtUnitRupiah keeps sub-rupiah precision', () => {
  expect(fmtUnitRupiah('0.002000').replace(/\s/g, '')).toBe('Rp0,002');
  expect(fmtUnitRupiah('100.000000').replace(/\s/g, '')).toBe('Rp100');
  expect(fmtUnitRupiah(null)).toBe('—');
});

test('normalizeDecimal accepts a comma decimal and trims', () => {
  expect(normalizeDecimal(' 0,25 ')).toBe('0.25');
  expect(normalizeDecimal('0.25')).toBe('0.25');
  expect(normalizeDecimal('100')).toBe('100');
});

test('fmtAgo picks the largest unit that fits', () => {
  const now = Date.parse('2026-12-13T08:00:00Z');
  expect(fmtAgo('2026-12-10T08:00:00Z', now)).toBe('3 hari yang lalu');
  expect(fmtAgo('2026-12-13T07:15:00Z', now)).toBe('45 menit yang lalu');
  expect(fmtAgo('2026-12-13T07:59:50Z', now)).toBe('10 detik yang lalu');
});
