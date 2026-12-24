// A ripple that spreads from where a button was pressed (.btn-ripple in
// index.css). One listener on the document covers every button class
// (.btn-primary and the others @apply .btn, so the element itself carries
// only its variant class), including buttons added later. Skipped under
// reduced motion and on disabled buttons.
const BUTTON_SELECTOR = '.btn, .btn-primary, .btn-secondary, .btn-accent, .btn-ghost, .btn-danger';
export function installButtonRipple(): () => void {
  if (typeof document === 'undefined') return () => {};
  const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  const onDown = (e: PointerEvent) => {
    if (reduced()) return;
    const target = e.target instanceof Element ? e.target.closest<HTMLElement>(BUTTON_SELECTOR) : null;
    if (!target || target.matches(':disabled, [aria-disabled="true"]')) return;
    const rect = target.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height) * 2;
    const ripple = document.createElement('span');
    ripple.className = 'btn-ripple';
    ripple.setAttribute('aria-hidden', 'true');
    ripple.style.width = ripple.style.height = `${size}px`;
    ripple.style.left = `${e.clientX - rect.left - size / 2}px`;
    ripple.style.top = `${e.clientY - rect.top - size / 2}px`;
    target.appendChild(ripple);
    ripple.addEventListener('animationend', () => ripple.remove(), { once: true });
    setTimeout(() => ripple.remove(), 1000);
  };
  document.addEventListener('pointerdown', onDown, { passive: true });
  return () => document.removeEventListener('pointerdown', onDown);
}
