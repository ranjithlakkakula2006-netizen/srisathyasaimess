import React, { useEffect, useRef, useState } from 'react';
import { observeElementOnce, prefersReducedMotion } from '../utils/scrollReveal';

export type ScrollRevealVariant = 'fade-up' | 'card' | 'fade';

interface ScrollRevealProps {
  children: React.ReactNode;
  variant?: ScrollRevealVariant;
  delayStep?: 0 | 1 | 2 | 3 | 4;
  className?: string;
}

const VARIANT_CLASSES: Record<ScrollRevealVariant, string> = {
  'fade-up': 'sr-fade-up',
  card: 'sr-card',
  fade: 'sr-fade',
};

const DELAY_CLASSES: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'sr-delay-0',
  1: 'sr-delay-1',
  2: 'sr-delay-2',
  3: 'sr-delay-3',
  4: 'sr-delay-4',
};

export const ScrollReveal: React.FC<ScrollRevealProps> = ({
  children,
  variant = 'fade-up',
  delayStep = 0,
  className = '',
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = prefersReducedMotion();
  const [isVisible, setIsVisible] = useState<boolean>(reduced);
  const [hasSettled, setHasSettled] = useState<boolean>(reduced);

  useEffect(() => {
    if (reduced) {
      setIsVisible(true);
      setHasSettled(true);
      return;
    }

    const el = ref.current;
    if (!el) return;

    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    const unobserve = observeElementOnce(el, () => {
      setIsVisible(true);
      settleTimer = setTimeout(() => {
        setHasSettled(true);
      }, 700 + delayStep * 45);
    });

    return () => {
      unobserve();
      if (settleTimer) clearTimeout(settleTimer);
    };
  }, [reduced, delayStep]);

  return (
    <div
      ref={ref}
      className={`sr-base ${VARIANT_CLASSES[variant]} ${isVisible ? `${DELAY_CLASSES[delayStep]} sr-visible` : 'sr-delay-0'} ${hasSettled ? 'sr-settled' : ''} ${className}`}
    >
      {children}
    </div>
  );
};
