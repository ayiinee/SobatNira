import { AnimatePresence, motion } from 'motion/react';
import type { ReactNode } from 'react';

export function PageTransition({ id, children }: { id: string; children: ReactNode }) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={id}
        initial={{ opacity: 0, y: 8, filter: 'blur(2px)' }}
        animate={{ opacity: 1, y: 0, filter: 'blur(0px)', transition: { duration: 0.35, ease: [0.32, 0.72, 0, 1] } }}
        exit={{ opacity: 0, transition: { duration: 0.12 } }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}
