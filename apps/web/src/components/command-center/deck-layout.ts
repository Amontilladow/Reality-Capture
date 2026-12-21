// Geometry for the sticky-note deck. Pure, so it can be tested without a DOM.
// Closed, the notes sit in a loose pile with the next ones peeking out behind
// the top one. Open (pointer over the deck, a focused note, or a tap on touch),
// they fan out like a hand of cards; the note under the pointer stands up and
// its neighbours ripple away from it (the idea behind the Riffle figure in
// lucasmarkes/hairline).

export const CARD_W = 248;
export const CARD_H = 208;
export const DECK_TOP = 40;
export const DECK_HEIGHT = CARD_H + DECK_TOP + 40;
export const MAX_IN_DECK = 9;

export interface CardPose { x: number; y: number; rotate: number; scale: number; z: number }

/** Horizontal distance between neighbouring notes once fanned, so the fan always fits `width`. */
export function fanStep(width: number, count: number): number {
  if (count <= 1) return 0;
  const room = Math.max(width - CARD_W - 32, 0);
  return Math.min(Math.max(room / (count - 1), 28), 132);
}

export function cardPose(i: number, count: number, open: boolean, active: number | null, step: number): CardPose {
  if (!open) {
    const depth = Math.min(i, 5);
    const side = i % 2 === 0 ? 1 : -1;
    return { x: depth * 7 * side, y: depth === 0 ? 0 : -depth * 5, rotate: depth * 1.3 * side * (i === 0 ? 0 : 1), scale: 1 - depth * 0.012, z: count - i };
  }
  const mid = (count - 1) / 2;
  const off = i - mid;
  let x = off * step;
  let y = off * off * 2.2;
  let rotate = off * Math.min(3.2, 26 / Math.max(count, 1));
  let scale = 1;
  let z = i + 1;
  if (active !== null) {
    if (i === active) {
      y -= 34;
      rotate = 0;
      scale = 1.06;
      z = 100;
    } else {
      // The ripple: neighbours step aside, the further away the less.
      const d = i - active;
      x += Math.sign(d) * (34 / (1 + (Math.abs(d) - 1) * 1.1));
    }
  }
  return { x, y, rotate, scale, z };
}
