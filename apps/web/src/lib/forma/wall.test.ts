import { describe, expect, it } from 'vitest';
import { continuousBeam } from './beam';
import { concretePressure, designWall, newWall, pressureAt, unitWeightCoefficient, wallDxf, wallQuantities, wallXlsx, type Wall, type WallDesign } from './wall';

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

describe('ACI 347 pressure', () => {
  const aci = (w: Wall, rate: number, temperature: number, height: number) =>
    concretePressure({ ...w, pourHeight: height, formHeight: height, pressure: { ...w.pressure, method: 'aci', rate, temperature, cc: 1, density: 23.5 } }).max;

  it('uses the column, slow wall and fast wall equations', () => {
    expect(aci(newWall('column'), 1.5, 20, 4)).toBeCloseTo(7.2 + (785 * 1.5) / 37.8, 2);
    expect(aci(newWall(), 2.4, 34, 7)).toBeCloseTo(7.2 + 1156 / 51.8 + (244 * 2.4) / 51.8, 2);
    expect(aci(newWall(), 0.5, 30, 3)).toBeCloseTo(30, 2); // minimum
    expect(aci(newWall(), 5, 20, 4)).toBeCloseTo(23.5 * 4, 2); // liquid
    expect(unitWeightCoefficient(25)).toBeCloseTo(25000 / 9.81 / 2320, 4);
  });
});

describe('wall and column formwork', () => {
  it('checks bearing under the girders and a minimum bracing load', () => {
    const w = newWall();
    const d = solve(w);
    expect(check(d, 'Crushing').ratio).toBeCloseTo((Math.max(...d.walerLoads) * 0.3 * 1000) / (80 * 100) / 2.5, 3);
    // Calm day: 1.5 kN/m at the top of 3.75 m, held at 2.7 m, 60 degree prop at 2.4 m.
    expect(solve({ ...w, wind: { ...w.wind, speed: 0 } }).propForce).toBeCloseTo((1.5 * 3.75 * 2.4) / 2.7 / 0.5, 2);
  });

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

describe('supplier figures', () => {
  const single = (): Wall => {
    const w = newWall('single');
    return { ...w, pressure: { ...w.pressure, method: 'given', given: 20, rate: 3 } };
  };

  it('questions a given pressure below CIRIA', () => {
    const c = check(solve(single()), 'Given pressure');
    expect(c.status).toBe('REVIEW');
    expect(c.detail).toContain('Ask for the basis');
  });

  it('shares the pull between anchors and questions stated reactions that fall short', () => {
    const one = solve(single());
    const w = single();
    const two = solve({ ...w, hardware: { ...w.hardware, anchorsPerFrame: 2, reportedAnchor: 5 } });
    expect(two.anchorForce).toBeCloseTo(one.anchorForce / 2, 6);
    expect(check(two, "Supplier's anchor force").detail).toContain('where the rest of the load goes');
    expect(wallQuantities(w, one).find((b) => b.item === 'Anchor tie assembly')!.quantity * 2)
      .toBe(wallQuantities({ ...w, hardware: { ...w.hardware, anchorsPerFrame: 2 } }, two).find((b) => b.item === 'Anchor tie assembly')!.quantity);
  });
});

describe('panel ties', () => {
  it('loads each tie level with its share of the pressure', () => {
    const w: Wall = { ...newWall(), facing: 'panel' };
    const d = solve(w);
    const closer = solve({ ...w, layout: { ...w.layout, walerHeights: [0.3, 0.9, 1.5, 2.1, 2.9] } });
    expect(closer.tieLoad).toBeLessThan(d.tieLoad);
    expect(check(d, 'Walers, and the panel').status).toBe('NOT CHECKED');
  });
});

describe('DIN 18218 pressure', () => {
  const din = (next: Partial<Wall['pressure']>, height = 6): Wall => {
    const w = newWall();
    return { ...w, pourHeight: height, formHeight: height, pressure: { ...w.pressure, method: 'din', rate: 2, setting: 5, temperature: 20, refTemperature: 20, ...next } };
  };
  const max = (next: Partial<Wall['pressure']>, height?: number) => concretePressure(din(next, height)).max;

  it('follows the class, setting time and density, within the liquid head', () => {
    expect(max({})).toBeCloseTo(14 * 2 + 18, 6);
    expect(max({ setting: 10 })).toBeCloseTo((14 * 2 + 18) * 1.385, 6);
    expect(max({ consistency: 'F5', setting: 10 })).toBeCloseTo(25 + 30 * 2 * 2, 6);
    expect(max({ consistency: 'F1', rate: 0.2 })).toBeCloseTo(25, 6);
    expect(max({ density: 22 })).toBeCloseTo((46 * 22) / 25, 6);
    expect(max({ consistency: 'SCC', rate: 6 }, 3)).toBeCloseTo(75, 6);
  });

  it('adjusts for temperature and deep vibration', () => {
    expect(max({ temperature: 15 })).toBeCloseTo(46 * 1.15, 6);
    expect(max({ temperature: 25 })).toBeCloseTo(46, 6);
    expect(max({ temperature: 25, warmCredit: true })).toBeCloseTo(46 * 0.85, 6);
    expect(max({ temperature: 35, warmCredit: true })).toBeCloseTo(46 * 0.7, 6);
    expect(max({ immersion: 3 })).toBeCloseTo(75, 6);
  });

  it('refuses pours outside the standard and questions a lower given value', () => {
    expect(designWall(din({ rate: 8 }))).toHaveProperty('errors');
    expect(designWall(din({ temperature: 8 }))).toHaveProperty('errors');
    const w = din({});
    const d = solve({ ...w, pressure: { ...w.pressure, method: 'given', given: 30 } });
    expect(check(d, 'Given pressure').detail).toContain('DIN 18218 46.0');
    expect(check(solve(w), 'DIN 18218 conditions').status).toBe('REVIEW');
  });
});
