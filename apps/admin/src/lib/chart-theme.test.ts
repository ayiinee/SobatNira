// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chartTheme } from './chart-theme';

afterEach(() => vi.unstubAllGlobals());

describe('chartTheme', () => {
  it('turns animation off for reduced motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    expect((chartTheme() as { animation: boolean }).animation).toBe(false);
  });
  it('keeps animation otherwise', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    expect((chartTheme() as { animation?: boolean }).animation).not.toBe(false);
  });
});
