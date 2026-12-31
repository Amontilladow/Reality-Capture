import { useLayoutEffect, type RefObject } from 'react';
import { EASE_OUT_CSS } from '../motion';
import { prefersReducedMotion } from './use-count-up';

// Where each tab bar's highlight was last drawn. Kept outside React because pages that share a tab bar each render
// their own copy: on a move between them the bar is rebuilt, and this is where the highlight slides from.
const last = new Map<string, { x: number; y: number; w: number }>();

/** Slides the `[data-pill]` inside the selected tab from wherever it was last time. `bar` names one tab set. */
export function useSlidingPill(root: RefObject<HTMLElement>, bar: string, selected: string) {
  useLayoutEffect(() => {
    const pill = root.current?.querySelector<HTMLElement>('[data-pill]');
    const tab = pill?.parentElement;
    if (!pill || !tab) return;
    const from = last.get(bar);
    const to = { x: tab.offsetLeft, y: tab.offsetTop, w: tab.offsetWidth };
    last.set(bar, to);
    if (!from || (from.x === to.x && from.y === to.y) || !pill.animate || prefersReducedMotion()) return;
    pill.animate(
      [{ transform: `translate(${from.x - to.x}px, ${from.y - to.y}px)`, width: `${from.w}px` }, { transform: 'none', width: `${to.w}px` }],
      { duration: 320, easing: EASE_OUT_CSS },
    );
  }, [root, bar, selected]);
}
