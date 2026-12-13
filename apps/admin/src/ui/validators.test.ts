import { describe, expect, it } from 'vitest';
import { email, minLength, required, validate } from './validators';

describe('validators', () => {
  it('required', () => expect(validate('', [required()])).toBe('Wajib diisi.'));
  it('email', () => {
    expect(validate('a@b', [email])).toBe('Email belum lengkap, contoh: nama@perusahaan.co.id');
    expect(validate('a@b.co', [email])).toBeNull();
  });
  it('minLength', () => expect(validate('ab', [minLength(3)])).toBe('Minimal 3 karakter.'));
});
