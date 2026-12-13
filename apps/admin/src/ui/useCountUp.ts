import { animate, useReducedMotion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';

export function useCountUp(target: number | null, ms = 900): number | null {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState<number | null>(reduced ? target : target === null ? null : 0);
  const from = useRef(0);

  useEffect(() => {
    if (target === null) { setShown(null); return; }
    if (reduced) { from.current = target; setShown(target); return; }
    const c = animate(from.current, target, {
      duration: ms / 1000,
      ease: [0.165, 0.84, 0.44, 1], // ease-out quartic
      onUpdate: (v) => { from.current = v; setShown(v); },
      onComplete: () => { from.current = target; setShown(target); },
    });
    return () => c.stop();
  }, [target, ms, reduced]);

  return target === null ? null : shown;
}
