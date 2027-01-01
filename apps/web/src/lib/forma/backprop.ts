import { inside, bounds } from './geometry';
import type { BackProp, Check, Slab } from './types';

export interface BackPropLevel {
  /** kN/m2 arriving on this slab, taken by it, and passed on to the props below it. */
  applied: number;
  resisted: number;
  passed: number;
  grid: number;
  propLoad: number;
  /** Grid points inside the outline; an estimate for ordering. */
  props: number;
}

function count(slab: Slab, grid: number): number {
  const b = bounds(slab.outline);
  const nx = Math.max(1, Math.ceil((b.x1 - b.x0) / grid - 1e-9));
  const ny = Math.max(1, Math.ceil((b.y1 - b.y0) / grid - 1e-9));
  let n = 0;
  for (let i = 0; i <= nx; i++) {
    for (let j = 0; j <= ny; j++) {
      const x = b.x0 + ((b.x1 - b.x0) * i) / nx, y = b.y0 + ((b.y1 - b.y0) * j) / ny;
      if (inside(slab.outline, x, y) && !slab.openings.some((o) => inside(o, x, y))) n++;
    }
  }
  return n;
}

/**
 * Each slab takes its available share of what arrives; props below it carry the rest to the next.
 * `load` is the pour on the falsework (kN/m2). Stops where nothing is left to pass down.
 */
export function backProps(b: BackProp, load: number, slab: Slab): { levels: BackPropLevel[]; remaining: number } {
  const levels: BackPropLevel[] = [];
  let left = load;
  for (const l of b.levels) {
    if (left <= 1e-9) break;
    const resisted = Math.min(left, (l.capacity * l.available) / 100);
    const passed = left - resisted;
    levels.push({ applied: left, resisted, passed, grid: l.grid, propLoad: passed * l.grid * l.grid, props: passed > 1e-9 ? count(slab, l.grid) : 0 });
    left = passed;
  }
  return { levels, remaining: left };
}

export function backPropChecks(b: BackProp, load: number, slab: Slab, basisOk: boolean): Check[] {
  const ok = basisOk && b.confirmed && b.source.trim() !== '';
  const { levels, remaining } = backProps(b, load, slab);
  const checks: Check[] = levels.map((l, i) => {
    const below = `below floor ${i + 1} under the pour`;
    const share = `${l.applied.toFixed(2)} kN/m² arrives, slab takes ${l.resisted.toFixed(2)}`;
    if (l.passed <= 1e-9) return { group: 'Back-propping', name: `No back-props needed ${below}`, status: ok ? 'PASS' : 'REVIEW', detail: share };
    const ratio = l.propLoad / b.swl;
    return {
      group: 'Back-propping', name: `Back-props ${below}`, ratio, status: ratio > 1 + 1e-9 ? 'FAIL' : ok ? 'PASS' : 'REVIEW',
      detail: `${share}, ${l.passed.toFixed(2)} passes down on a ${l.grid} × ${l.grid} m grid: ${l.propLoad.toFixed(1)} of ${b.swl} kN per prop`,
    };
  });
  if (remaining > 1e-9) checks.push({ group: 'Back-propping', name: 'Load left below the lowest floor listed', status: 'REVIEW', detail: `${remaining.toFixed(2)} kN/m² still has to reach the ground or a structure checked for it. Add a floor or confirm the support.` });
  return checks;
}
