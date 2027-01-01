// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { createSteadyOutline } from './live';

const at = (x: number) => ({ topLeft: { x, y: 0 }, topRight: { x: x + 100, y: 0 }, bottomRight: { x: x + 100, y: 100 }, bottomLeft: { x, y: 100 } });

describe('the live outline', () => {
  it('appears after two frames agree and then ignores hand shake', () => {
    const steady = createSteadyOutline();
    expect(steady(at(10), 1000, 1000).quad).toBeNull();
    expect(steady(at(12), 1000, 1100).quad).toEqual(at(12));
    for (const [i, x] of [16, 7, 18, 9].entries()) expect(steady(at(x), 1000, 1200 + i * 100).quad).toEqual(at(12));
  });

  it('does not jump to something seen in one frame only, but follows a page that really moved', () => {
    const steady = createSteadyOutline();
    steady(at(0), 1000, 1000); steady(at(0), 1000, 1100);
    expect(steady(at(500), 1000, 1200)).toEqual({ quad: at(0), fresh: false });
    expect(steady(at(0), 1000, 1300).quad).toEqual(at(0));
    steady(at(400), 1000, 1400);
    expect(steady(at(405), 1000, 1500)).toEqual({ quad: at(405), fresh: true });
  });

  it('glides after a slow move and disappears once the page is gone', () => {
    const steady = createSteadyOutline();
    steady(at(0), 1000, 1000); steady(at(0), 1000, 1100);
    expect(steady(at(50), 1000, 1200).quad!.topLeft.x).toBeCloseTo(20);
    expect(steady(null, 1000, 1500).quad).not.toBeNull();
    expect(steady(null, 1000, 2000).quad).toBeNull();
  });
});
