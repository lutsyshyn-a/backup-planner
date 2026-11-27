import { createContext, useContext } from 'react';
import type { Transition } from 'motion/react';

export const AnimationContext = createContext(true);

export function useAnimations() {
  return useContext(AnimationContext);
}

export const easeOut = [0.22, 1, 0.36, 1] as const;
export const quickSpring = { type: 'spring', stiffness: 430, damping: 34 } satisfies Transition;
