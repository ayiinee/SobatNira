import { AnimatePresence, motion } from 'motion/react';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import './Toast.css';

type Item = { id: number; kind: 'success' | 'error'; msg: string };
type Api = { success(msg: string): void; error(msg: string): void };
const Ctx = createContext<Api | null>(null);

export function useToast(): Api {
  const c = useContext(Ctx);
  if (!c) throw new Error('useToast harus dipakai di dalam ToastProvider.');
  return c;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const next = useRef(0);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => { const t = timers.current; return () => t.forEach(clearTimeout); }, []);
  const push = useCallback((kind: Item['kind'], msg: string) => {
    const id = next.current++;
    setItems((s) => [...s, { id, kind, msg }].slice(-3));
    const t = setTimeout(() => { timers.current.delete(t); setItems((s) => s.filter((i) => i.id !== id)); }, 4000);
    timers.current.add(t);
  }, []);
  const api = useMemo<Api>(() => ({ success: (m) => push('success', m), error: (m) => push('error', m) }), [push]);

  return (
    <Ctx.Provider value={api}>
      {children}
      <div className="ui-toasts" aria-live="polite">
        <AnimatePresence>
          {items.map((i) => (
            <motion.div
              key={i.id}
              role={i.kind === 'error' ? 'alert' : 'status'}
              className={`ui-toast ui-toast-${i.kind}`}
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            >
              {i.msg}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </Ctx.Provider>
  );
}
