import { describe, expect, it } from 'vitest';
import { continuousBeam } from './beam';
import { concretePressure, designWall, newWall, pressureAt, wallDxf, wallQuantities, wallXlsx, type Wall, type WallDesign } from './wall';

const solve = (w: Wall) => designWall(w) as WallDesign;
const check = (d: WallDesign, name: string) => d.checks.find((c) => c.name.startsWith(name))!;
const pour = (w: Wall, rate: number, form: number, height = form): Wall => ({ ...w, formHeight: form, pourHeight: height, pressure: { ...w.pressure, rate, temperature: 25 } });

describe('beam solver', () => {
  it('matches the closed forms', () => {
    const simple = continuousBeam(4, [0, 4], () => 10, 100);
    expect(simple.reactions).toEqual([expect.closeTo(20, 3), expect.closeTo(20, 3)]);
    expect(simple.M).toBeCloseTo(20, 2);
    expect(simple.d).toBeCloseTo(((5 * 10 * 4 ** 4) / (384 * 100)) * 1000, 0);
    const two = continuousBeam(8, [0, 4, 8], () => 10, 100);
    expect(two.reactions[1]).toBeCloseTo(50, 2);
    expect(two.M).toBeCloseTo(20, 2);
  });

  it('handles a varying load', () => {
    const r = continuousBeam(3, [0, 3], (x) => 20 * (1 - x / 3), 500);
    expect(r.reactions).toEqual([expect.closeTo(20, 2), expect.closeTo(10, 2)]);
    expect(r.M).toBeCloseTo((20 * 3 * 3) / (9 * Math.sqrt(3)), 2);
  });
});

describe('concrete pressure', () => {
  it('follows the rate, temperature and shape, and never exceeds liquid', () => {
    expect(concretePressure(pour(newWall(), 0.36, 3.6)).max).toBeCloseTo(30, 1);
    expect(concretePressure(pour(newWall('column'), 6.35, 3.9, 3.55)).max).toBeCloseTo(88.75, 2);
  });

  it('is liquid from the top of the pour and constant below', () => {
    const w = pour(newWall(), 0.36, 3.6);
    expect(pressureAt(w, 3.6)).toBe(0);
    expect(pressureAt(w, 3.1)).toBeCloseTo(12.5, 2);
    expect(pressureAt(w, 2.4)).toBeCloseTo(30, 1);
    expect(pressureAt(w, 0)).toBeCloseTo(30, 1);
    // 30 x 2.4 full depth plus the 1.2 m liquid wedge.
    expect(solve(w).thrust).toBeCloseTo(90, 0);
  });
});

describe('wall and column formwork', () => {
  it('never passes unconfirmed values', () => {
    for (const kind of ['double', 'single', 'column'] as const) {
      const d = solve(newWall(kind));
      expect(d.checks.some((c) => c.status === 'PASS')).toBe(false);
    }
  });

  it('loads every waler so the reactions add up to the pressure on the girder', () => {
    const d = solve(newWall());
    expect(d.walerLoads.reduce((a, b) => a + b, 0)).toBeCloseTo(d.thrust, 0);
    expect(check(d, 'Heaviest tie').ratio).toBeCloseTo(d.tieLoad / 90, 3);
  });

  it('fails a fast pour on the same layout', () => {
    const w = newWall();
    const fast = solve({ ...w, pressure: { ...w.pressure, method: 'liquid' } });
    expect(fast.max).toBe(90);
    expect(fast.overall).toBe('FAIL');
  });

  it('resolves a one-sided frame into anchor tension and rear reaction', () => {
    const w = newWall('single');
    const d = solve({ ...w, pourHeight: 3, formHeight: 3, pressure: { ...w.pressure, method: 'liquid' }, hardware: { ...w.hardware, frameSpacing: 1 }, layout: { ...w.layout, walerHeights: [0.4, 1.4, 2.5] } });
    // Liquid 3 m: thrust 112.5 kN/m, moment 112.5 kNm about the base.
    expect(d.anchorForce).toBeCloseTo(112.5 * Math.SQRT2, 1);
    expect(d.rearReaction).toBeCloseTo(45, 1);
    expect(check(d, 'Anchor tie').status).toBe('FAIL');
    expect(check(d, 'Rear foot').status).toBe('NOT CHECKED');
    expect(d.checks.some((c) => c.name.startsWith('Push-pull'))).toBe(false);
  });

  it('checks a panel system against its rating', () => {
    const w = { ...newWall(), facing: 'panel' as const };
    expect(check(solve(w), 'Concrete pressure within').status).toBe('REVIEW');
    expect(check(solve({ ...w, hardware: { ...w.hardware, panelPressure: 20 } }), 'Concrete pressure within').status).toBe('FAIL');
  });

  it('rejects impossible input and produces the outputs', async () => {
    expect(designWall({ ...newWall(), formHeight: 2 })).toHaveProperty('errors');
    for (const kind of ['double', 'single', 'column'] as const) {
      const w = newWall(kind);
      const d = solve(w);
      expect(wallQuantities(w, d).length).toBeGreaterThan(2);
      expect(wallDxf(w, d)).toContain('NOT FOR CONSTRUCTION');
    }
    const w = newWall();
    expect(new Uint8Array(await wallXlsx(w, solve(w))).slice(0, 2)).toEqual(new Uint8Array([0x50, 0x4b]));
  });
});
