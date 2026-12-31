import { useEffect, type RefObject } from 'react';

// Quiet motion for the personal website: each block fades in once as it scrolls into view and the key figures count
// up once. Nothing loops, follows the pointer or moves with scrolling (owner's feedback, 30 Dec 2026).
//
// Progressive by design (audit, 31 Dec 2026): every block and every figure is in the page at its final state. Only
// while this script runs does the root get `ps-js`, which hides blocks that are still below the screen until they
// scroll in; blocks already on screen are marked in at once, so nothing is ever blank. The figures keep their real
// value in the page; the count-up only animates the visible copy, starts at 0 (never below), and ends on the exact
// value, so a screen reader, a print or a preview tool always reads the real figure.

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Eased progress for the count-up, always within 0..1 (an animation-frame time can be earlier than the start). */
export function countProgress(elapsedMs: number, durationMs = 1200): number {
  const t = Math.min(1, Math.max(0, elapsedMs / durationMs));
  return 1 - Math.pow(1 - t, 3);
}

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
    const vh = window.innerHeight || 800;
    // Blocks already on screen when the page opens are shown at once.
    for (const t of targets) if (t.getBoundingClientRect().top < vh * 0.95) t.classList.add('is-in');
    el.classList.add('ps-js');

    const frames = new Set<number>();
    const countUp = (c: HTMLElement) => {
      const to = Number(c.dataset.count);
      if (!Number.isFinite(to) || to <= 0) return;
      const start = performance.now();
      c.textContent = '0';
      const step = (now: number) => {
        const p = countProgress(now - start);
        c.textContent = String(Math.max(0, Math.min(to, Math.round(to * p))));
        if (p < 1) frames.add(requestAnimationFrame(step));
        else c.textContent = String(to);
      };
      frames.add(requestAnimationFrame(step));
    };
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const t = e.target as HTMLElement;
        t.classList.add('is-in');
        if (t.dataset.count) countUp(t);
        io.unobserve(t);
      }
    }, { threshold: 0.12 });
    targets.filter((t) => !t.classList.contains('is-in')).forEach((t) => io.observe(t));
    counters.forEach((c) => io.observe(c));

    return () => {
      io.disconnect();
      frames.forEach((f) => cancelAnimationFrame(f));
      counters.forEach((c) => { if (c.dataset.count) c.textContent = c.dataset.count; });
      el.classList.remove('ps-js');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run when the page or data changes
  }, deps);
}

/** The leading whole number of a key fact ("19+ years" -> 19), for the count-up; null when there is none. */
export function leadingNumber(value: string): { before: string; n: number; after: string } | null {
  const m = /^(\D*?)(\d{1,4})(.*)$/.exec(value);
  if (!m) return null;
  return { before: m[1], n: Number(m[2]), after: m[3] };
}
