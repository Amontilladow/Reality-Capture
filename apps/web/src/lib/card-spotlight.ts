// Tells a hovered .panel-interactive card where the mouse is (--mx, --my), for the soft light in index.css.
// One listener for the whole document, like button-ripple.ts; it writes CSS variables only, so nothing re-renders.
export function installCardSpotlight(): () => void {
  if (typeof document === 'undefined') return () => {};
  const onMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || !(e.target instanceof Element)) return;
    const card = e.target.closest<HTMLElement>('.panel-interactive');
    if (!card) return;
    const r = card.getBoundingClientRect();
    card.style.setProperty('--mx', `${e.clientX - r.left}px`);
    card.style.setProperty('--my', `${e.clientY - r.top}px`);
  };
  document.addEventListener('pointermove', onMove, { passive: true });
  return () => document.removeEventListener('pointermove', onMove);
}
