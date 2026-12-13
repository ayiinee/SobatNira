import { describe, expect, it } from 'vitest';
import { normalizeOtp } from './otp';

describe('normalizeOtp', () => {
  it('drops spaces', () => expect(normalizeOtp('12 34 56')).toBe('123456'));
  it('keeps the first 6 digits', () => expect(normalizeOtp('1234567')).toBe('123456'));
  it('drops non-digits', () => expect(normalizeOtp('ab')).toBe(''));
});
