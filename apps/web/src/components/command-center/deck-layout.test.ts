import { describe, it, expect } from 'vitest';
import { cardPose, fanStep, CARD_W } from './deck-layout';

describe('deck layout', () => {
  it('piles the notes with the first on top', () => {
    const top = cardPose(0, 5, false, null, 0);
    const back = cardPose(3, 5, false, null, 0);
    expect(top.z).toBeGreaterThan(back.z);
    expect(top).toMatchObject({ x: 0, y: 0, rotate: 0 });
    expect(back.x).not.toBe(0);
  });

  it('fans the notes symmetrically across the width', () => {
    const step = fanStep(900, 5);
    const left = cardPose(0, 5, true, null, step);
    const right = cardPose(4, 5, true, null, step);
    expect(left.x).toBeCloseTo(-right.x);
    expect(right.x + CARD_W / 2).toBeLessThanOrEqual(450);
  });

  it('shrinks the spacing on a narrow screen and never goes below the minimum', () => {
    expect(fanStep(400, 9)).toBe(28);
    expect(fanStep(1400, 3)).toBe(132);
    expect(fanStep(800, 1)).toBe(0);
  });

  it('lifts the active note to the front and pushes neighbours away', () => {
    const step = fanStep(900, 5);
    const rest = cardPose(3, 5, true, null, step);
    const active = cardPose(2, 5, true, 2, step);
    const next = cardPose(3, 5, true, 2, step);
    expect(active).toMatchObject({ z: 100, rotate: 0, scale: 1.06 });
    expect(next.x).toBeGreaterThan(rest.x);
    expect(cardPose(1, 5, true, 2, step).x).toBeLessThan(cardPose(1, 5, true, null, step).x);
  });
});
