import { useEffect, type RefObject } from 'react';

// Quiet motion for the personal website: each block fades in once as it scrolls into view and the key figures count
// up once. Nothing loops, follows the pointer or moves with scrolling (owner's feedback, 30 Dec 2026). One
// IntersectionObserver, and nothing at all for visitors who ask their device for reduced motion.

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Adds `is-in` to every `[data-reveal]` inside `root` once it scrolls into view, and counts up `[data-count]`. */
export function usePersonalSiteMotion(root: RefObject<HTMLElement>, deps: unknown[] = []) {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const targets = Array.from(el.querySelectorAll<HTMLElement>('[data-reveal]'));
    const counters = Array.from(el.querySelectorAll<HTMLElement>('[data-count]'));
    if (reduced() || typeof IntersectionObserver === 'undefined') {
      targets.forEach((t) => t.classList.add('is-in'));
      return;
    }
    const countUp = (c: HTMLElement) => {
      const to = Number(c.dataset.count);
      if (!Number.isFinite(to) || to <= 0) return;
      const start = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / 1200);
        c.textContent = String(Math.round(to * (1 - Math.pow(1 - t, 3))));
        if (t < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const t = e.target as HTMLElement;
        t.classList.add('is-in');
        if (t.dataset.count) countUp(t);
        io.unobserve(t);
      }
    }, { threshold: 0.15 });
    targets.forEach((t) => io.observe(t));
    counters.forEach((c) => io.observe(c));

    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run when the page or data changes
  }, deps);
}

/** The leading whole number of a key fact ("19+ years" -> 19), for the count-up; null when there is none. */
export function leadingNumber(value: string): { before: string; n: number; after: string } | null {
  const m = /^(\D*?)(\d{1,4})(.*)$/.exec(value);
  if (!m) return null;
  return { before: m[1], n: Number(m[2]), after: m[3] };
}
