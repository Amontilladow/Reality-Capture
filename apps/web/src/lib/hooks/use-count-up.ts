import { useEffect, useRef, useState } from 'react';

// Dashboard figures count up once, the first time they scroll into view
// (pattern from the 23 Dec 2026 dashboard review), so a page of numbers
// reads as "just loaded" instead of popping in. Rules:
//  - plays once per mounted figure; later changes (a socket push, a refetch)
//    show the new value straight away, because a number that keeps rolling
//    is harder to read than one that changes;
//  - only whole numbers animate; a formatted string or a decimal is shown as
//    given;
//  - nothing moves when the device asks for reduced motion, or where the
//    browser has no IntersectionObserver (tests, old browsers): the final
//    value is rendered from the first paint.

const DURATION_MS = 1200;

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

export function canAnimate(): boolean {
  return typeof window !== 'undefined'
    && typeof IntersectionObserver !== 'undefined'
    && typeof window.requestAnimationFrame === 'function'
    && !prefersReducedMotion();
}

/** True once the element has been on screen. Starts true where nothing can animate. */
export function useInViewOnce<T extends Element>() {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(() => !canAnimate());
  useEffect(() => {
    if (seen) return;
    const el = ref.current;
    if (!el) { setSeen(true); return; }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect(); }
    }, { threshold: 0.2 });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return [ref, seen] as const;
}

const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;

/**
 * The figure to show for `target`: counts from 0 up to it once, the first
 * time `active` turns true. Returns the target itself whenever there is
 * nothing to animate.
 */
export function useCountUp(target: number | null, active: boolean): number | null {
  const animatable = target !== null && Number.isInteger(target) && target > 0 && canAnimate();
  const played = useRef(!animatable);
  const [shown, setShown] = useState<number | null>(animatable ? 0 : target);

  useEffect(() => {
    if (target === null) { setShown(null); return; }
    if (played.current || !Number.isInteger(target) || target <= 0) { setShown(target); played.current = true; return; }
    if (!active) return;
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / DURATION_MS);
      setShown(Math.round(easeOutCubic(t) * target));
      if (t < 1) frame = requestAnimationFrame(tick);
      else played.current = true;
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, active]);

  return shown;
}

/** Convenience for a single figure: the ref to put on its element and the value to print. */
export function useCountUpOnView<T extends Element>(target: number | null) {
  const [ref, seen] = useInViewOnce<T>();
  return [ref, useCountUp(target, seen)] as const;
}
