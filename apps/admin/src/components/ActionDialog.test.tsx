import { beforeEach, describe, expect, it, vi } from 'vitest';

// No DOM in this suite: run hooks against a tiny slot store so the component can be called like a renderer.
const slots: unknown[] = [];
let cursor = 0;
vi.mock('react', async (orig) => ({
  ...(await orig<typeof import('react')>()),
  useRef: (init: unknown) => (slots[cursor] ??= { current: init }, slots[cursor++]),
  useState: (init: unknown) => {
    const i = cursor++;
    if (!(i in slots)) slots[i] = typeof init === 'function' ? (init as () => unknown)() : init;
    return [slots[i], (v: unknown) => { slots[i] = v; }];
  },
  useEffect: () => {},
}));

import { ActionDialog } from './ActionDialog';

type El = { props: { children?: unknown; onSubmit?: (e: unknown) => Promise<void> } };
const findForm = (n: unknown): El | null => {
  const el = n as El;
  if (!el || typeof el !== 'object' || !('props' in el)) return null;
  if (el.props.onSubmit) return el;
  for (const c of [el.props.children].flat()) { const f = findForm(c); if (f) return f; }
  return null;
};

describe('ActionDialog', () => {
  beforeEach(() => { slots.length = 0; });

  it('reuses the same Idempotency-Key when the user retries after a failure', async () => {
    const keys: string[] = [];
    const onSubmit = vi.fn(async (_v: Record<string, string>, _r: string, key: string) => {
      keys.push(key);
      if (keys.length === 1) throw new Error('boom');
    });
    const render = () => { cursor = 0; return findForm(ActionDialog({ title: 't', confirmLabel: 'Ok', reasonRequired: false, onSubmit, onClose: () => {} }))!; };
    await render().props.onSubmit!({ preventDefault() {} });
    await render().props.onSubmit!({ preventDefault() {} });
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });
});
