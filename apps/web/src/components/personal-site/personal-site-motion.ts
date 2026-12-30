import { useEffect, type RefObject } from 'react';

// Light motion for the personal website (owner's ask, 30 Dec 2026: "button movements and live moves"). Everything
// here uses transform and opacity only, runs off one scroll listener and one IntersectionObserver, and switches off
// completely for visitors who ask their device for reduced motion.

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

    // Scroll progress of the first screen, as a CSS variable the hero reads for its depth (photo and name move at
    // different rates).
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const p = Math.min(1, Math.max(0, window.scrollY / Math.max(1, window.innerHeight)));
        el.style.setProperty('--hero-p', p.toFixed(3));
      });
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });

    // Buttons that lean toward the pointer.
    const magnets = Array.from(el.querySelectorAll<HTMLElement>('[data-magnet]'));
    const offs: Array<() => void> = [];
    for (const m of magnets) {
      const move = (ev: PointerEvent) => {
        const r = m.getBoundingClientRect();
        const x = (ev.clientX - (r.left + r.width / 2)) / r.width;
        const y = (ev.clientY - (r.top + r.height / 2)) / r.height;
        m.style.transform = `translate(${(x * 10).toFixed(1)}px, ${(y * 8).toFixed(1)}px)`;
      };
      const leave = () => { m.style.transform = ''; };
      m.addEventListener('pointermove', move);
      m.addEventListener('pointerleave', leave);
      offs.push(() => { m.removeEventListener('pointermove', move); m.removeEventListener('pointerleave', leave); });
    }
    return () => {
      io.disconnect();
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
      offs.forEach((off) => off());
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
