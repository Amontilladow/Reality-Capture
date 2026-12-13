import { describe, it, expect } from 'vitest';
import { fullFrameCorners, insetCorners } from './pipeline';

describe('scanner geometry', () => {
  it('full-frame corners span the image', () => {
    const c = fullFrameCorners(100, 50);
    expect(c.topLeft).toEqual({ x: 0, y: 0 });
    expect(c.bottomRight).toEqual({ x: 99, y: 49 });
  });

  it('inset pulls every corner toward the centre and keeps the centre fixed', () => {
    const c = fullFrameCorners(101, 101); // centre at 50,50
    const i = insetCorners(c, 0.1);
    expect(i.topLeft.x).toBeCloseTo(5);
    expect(i.topLeft.y).toBeCloseTo(5);
    expect(i.bottomRight.x).toBeCloseTo(95);
    expect(i.bottomLeft.y).toBeCloseTo(95);
    expect((i.topLeft.x + i.bottomRight.x) / 2).toBeCloseTo(50);
    expect(insetCorners(c, 0)).toEqual(c);
  });
});
