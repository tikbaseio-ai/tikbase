import { motion, MotionConfig, type HTMLMotionProps } from 'framer-motion';
import type { ReactNode } from 'react';

/** Spring presets. One feel across the app: quick, slightly damped, no bounce. */
export const SPRING = { type: 'spring', stiffness: 380, damping: 34, mass: 0.9 } as const;
export const SPRING_SOFT = { type: 'spring', stiffness: 220, damping: 30, mass: 1 } as const;

/**
 * Wraps the app once. `reducedMotion="user"` makes framer-motion drop transform
 * and layout animation when the OS asks for less motion; opacity stays.
 */
export function MotionRoot({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user" transition={SPRING}>{children}</MotionConfig>;
}

/** Fade and rise into place when scrolled into view. Once. */
export function Reveal({
  children,
  delay = 0,
  y = 16,
  className,
  ...rest
}: { children: ReactNode; delay?: number; y?: number; className?: string } & Omit<HTMLMotionProps<'div'>, 'children'>) {
  return (
    <motion.div
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '0px 0px -8% 0px' }}
      transition={{ ...SPRING_SOFT, delay }}
      className={className}
      {...rest}
    >
      {children}
    </motion.div>
  );
}
