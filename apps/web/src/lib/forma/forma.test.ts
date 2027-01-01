import { describe, expect, it } from 'vitest';
import { design, type Design } from './design';
import { clipLine, inside, polygonArea } from './geometry';
import { compose } from './layout';
import { backPropChecks, backProps } from './backprop';
import { readDxfOutlines, toSlab, writeDxf } from './dxf';
import { writeXlsx } from './xlsx';
import { newProject } from './presets';
import { PROFILES } from './profiles';
import { cut, quantities } from './quantities';
import { loads, spanCheck, stack, standardCapacity, tubePermissible } from './structural';
import type { Project } from './types';

const solve = (p: Project, choice = 0) => {
  const d = design(p, choice);
  if ('errors' in d) throw new Error(d.errors.join(' '));
  return d as Design;
};
const confirm = (p: Project) => {
  const ok = { confirmed: true, source: 'test certificate' };
  p.basis = ok;
  p.plywood = { ...p.plywood, ...ok };
  p.joists = p.joists.map((m) => ({ ...m, ...ok }));
  p.bearers = p.bearers.map((m) => ({ ...m, ...ok }));
  p.props = { ...p.props, ...ok };
  return p;
};

describe('structural formulas', () => {
  it('matches hand calculations for a simple span', () => {
    const r = spanCheck(10, 2, { M: 10, Q: 20, EI: 500 }, 'simple', 270, 10);
    expect(r.M).toBeCloseTo(5);
    expect(r.Q).toBeCloseTo(10);
    expect(r.d).toBeCloseTo((5 * 10 * 16 * 1000) / (384 * 500));
    expect(r.ratios.bending).toBeCloseTo(0.5);
  });
  it('adds the UAE in-situ allowance and applies the ACI minimum', () => {
    const p = newProject();
    expect(loads(p, PROFILES.M4OS_UAE_DRAFT, 0.25).total).toBeCloseTo(6.25 + 0.5 + 0.75 + 0.75);
    expect(loads(p, PROFILES.ACI347, 0.1).total).toBeCloseTo(5.4);
    expect(loads(p, PROFILES.ACI347, 0.05).total).toBeCloseTo(4.8);
  });
  it('caps a standard by chart, jack and tube, and gives nothing beyond the chart', () => {
    const s = newProject().props;
    expect(standardCapacity(0.5, s)).toBeLessThanOrEqual(s.jackSwl);
    expect(standardCapacity(2, s)).toBeCloseTo(Math.min(20.6, tubePermissible(2, s.tube)));
    expect(standardCapacity(3, s)).toBe(0);
  });
  it('stacks standards so the jacks stay in range', () => {
    const s = stack(3.2, newProject().props)!;
    expect(s.jackEach).toBeGreaterThanOrEqual(0.1);
    expect(s.jackEach).toBeLessThanOrEqual(0.4);
    expect(s.pieces.reduce((a, b) => a + b, 0) + 2 * s.jackEach).toBeCloseTo(3.2);
  });
});

describe('geometry and layout', () => {
  const L: [number, number][] = [[0, 0], [10, 0], [10, 4], [4, 4], [4, 8], [0, 8]];
  it('measures and clips an L shaped slab with an opening', () => {
    expect(polygonArea(L)).toBe(56);
    expect(inside(L, 8, 6)).toBe(false);
    expect(clipLine(L, [[[1, 1], [2, 1], [2, 2], [1, 2]]], 'x', 1.5)).toEqual([[0, 1], [2, 8]]);
  });
  it('places prop lines with ledger lengths and end offsets in range', () => {
    const c = compose(0, 12, [0.9, 1.2, 1.5, 1.8], 1.8, [0.1, 0.4], [0.1, 0.4]);
    expect(c.standard).toBe(true);
    expect(c.lines[0]).toBeGreaterThanOrEqual(0.1 - 1e-9);
    expect(12 - c.lines[c.lines.length - 1]).toBeLessThanOrEqual(0.4 + 1e-9);
    c.lines.slice(1).forEach((v, i) => expect([0.9, 1.2, 1.5, 1.8].some((l) => Math.abs(l - (v - c.lines[i])) < 1e-9)).toBe(true));
  });
});

describe('design', () => {
  it('designs the default slab within every limit, but never PASS on unconfirmed values', () => {
    const d = solve(newProject());
    expect(d.overall).toBe('REVIEW REQUIRED');
    expect(d.checks.filter((c) => c.status === 'FAIL')).toEqual([]);
    expect(d.checks.filter((c) => c.group === 'Members').every((c) => c.status === 'REVIEW')).toBe(true);
    expect(d.maxPropLoad).toBeLessThanOrEqual(d.capacity);
    expect(d.checks.some((c) => c.status === 'NOT CHECKED')).toBe(true);
  });
  it('can PASS member checks once inputs and basis are confirmed, and still asks for review overall', () => {
    const d = solve(confirm(newProject()));
    expect(d.checks.filter((c) => c.group === 'Members').every((c) => c.status === 'PASS')).toBe(true);
    expect(d.overall).toBe('REVIEW REQUIRED');
  });
  it('a confirmed flag without a source does not count', () => {
    const p = confirm(newProject());
    p.plywood = { ...p.plywood, source: ' ' };
    expect(solve(p).checks.find((c) => c.name === 'Plywood')!.status).toBe('REVIEW');
  });
  it('carries the whole load, around beams, openings and an L shape', () => {
    const p = newProject();
    p.slab = { thickness: 0.22, outline: [[0, 0], [14, 0], [14, 6], [8, 6], [8, 10], [0, 10]], openings: [[[2, 2], [4, 2], [4, 4], [2, 4]]], beams: [{ axis: 'x', at: 7, width: 0.3, depth: 0.6 }] };
    const d = solve(p);
    expect(d.checks.find((c) => c.name.startsWith('Load take-down'))!.status).toBe('PASS');
    expect(d.checks.find((c) => c.name === 'Coverage of the slab')!.status).toBe('REVIEW');
    expect(d.checks.filter((c) => c.status === 'FAIL')).toEqual([]);
    expect(d.props.every((n) => !(n.x > 2 && n.x < 4 && n.y > 2 && n.y < 4))).toBe(true);
    expect(d.beams[0].sideRatio).toBeLessThanOrEqual(1);
  });
  it('needs fewer props for a thinner slab', () => {
    const thin = newProject(), thick = newProject();
    thin.slab.thickness = 0.15;
    thick.slab.thickness = 0.5;
    expect(solve(thin).props.length).toBeLessThanOrEqual(solve(thick).props.length);
  });
  it('reports what is wrong with bad input instead of designing', () => {
    const p = newProject();
    p.soffitHeight = 0;
    expect(design(p)).toHaveProperty('errors');
    p.soffitHeight = 14;
    p.slab.thickness = 1.4;
    p.props = { ...p.props, standards: [1] };
    expect(design(p)).toHaveProperty('errors');
  });
});

describe('quantities', () => {
  it('cuts from stock without losing pieces', () => {
    const lines = cut('T', [7, 2, 2, 1.5], [3, 4]);
    const total = lines.reduce((s, l) => s + l.count * l.cuts.reduce((a, b) => a + b, 0), 0);
    expect(total).toBeCloseTo(12.5);
    expect(lines.every((l) => l.cuts.reduce((a, b) => a + b, 0) <= l.stock)).toBe(true);
  });
  it('counts one base jack and one head per prop', () => {
    const p = newProject();
    const d = solve(p);
    const { boq } = quantities(p, d);
    expect(boq.find((l) => l.item === 'Base jack')!.quantity).toBe(d.props.length);
    expect(boq.find((l) => l.item === 'U-head jack')!.quantity).toBe(d.props.length);
  });
});

describe('back-propping', () => {
  const block = { swl: 20, confirmed: false, source: '', levels: [{ capacity: 5, available: 50, grid: 1.8 }, { capacity: 5, available: 70, grid: 2.5 }, { capacity: 5, available: 90, grid: 2.5 }] };
  const slab = newProject().slab;

  it('passes the load down until a floor can take what is left', () => {
    const r = backProps(block, 7.72, slab);
    expect(r.levels.map((l) => Number(l.passed.toFixed(2)))).toEqual([5.22, 1.72, 0]);
    expect(r.levels[0].propLoad).toBeCloseTo(16.91, 1);
    expect(r.levels[1].propLoad).toBeCloseTo(10.75, 2);
    expect(r.levels[2].props).toBe(0);
    expect(r.remaining).toBe(0);
  });

  it('never passes unconfirmed figures, fails an overloaded prop and reports load left over', () => {
    expect(backPropChecks(block, 7.72, slab, true).every((c) => c.status === 'REVIEW')).toBe(true);
    const confirmedBlock = { ...block, confirmed: true, source: 'loading plan' };
    expect(backPropChecks(confirmedBlock, 7.72, slab, true).every((c) => c.status === 'PASS')).toBe(true);
    expect(backPropChecks({ ...confirmedBlock, swl: 15 }, 7.72, slab, true)[0].status).toBe('FAIL');
    const short = backPropChecks({ ...confirmedBlock, levels: block.levels.slice(0, 1) }, 7.72, slab, true);
    expect(short[short.length - 1]).toMatchObject({ status: 'REVIEW', name: 'Load left below the lowest floor listed' });
  });

  it('joins the design, the quantities and input validation', () => {
    const p = { ...newProject(), backProp: block };
    const d = solve(p);
    expect(d.checks.filter((c) => c.group === 'Back-propping').length).toBeGreaterThan(0);
    expect(quantities(p, d).boq.some((l) => l.item.startsWith('Back-prop'))).toBe(true);
    expect(design({ ...p, backProp: { ...block, swl: 0 } })).toHaveProperty('errors');
  });
});

describe('drawing exchange', () => {
  const pline = (layer: string, pts: number[][]) => ['0', 'LWPOLYLINE', '8', layer, '70', '1', ...pts.flatMap(([x, y]) => ['10', String(x), '20', String(y)])];
  const dxf = ['0', 'SECTION', '2', 'ENTITIES',
    ...pline('SLAB', [[1000, 2000], [13000, 2000], [13000, 10000], [1000, 10000]]),
    ...pline('VOID', [[3000, 4000], [4000, 4000], [4000, 5000]]),
    ...pline('VOID', [[90000, 0], [91000, 0], [91000, 1000]]),
    '0', 'ENDSEC', '0', 'EOF'].join('\n');
  it('reads closed outlines, converts units and keeps only openings inside the slab', () => {
    const { outlines } = readDxfOutlines(dxf);
    expect(outlines).toHaveLength(3);
    const slab = toSlab(outlines, 0, 'VOID', 0.001);
    expect(slab.outline).toEqual([[0, 0], [12, 0], [12, 8], [0, 8]]);
    expect(slab.openings).toHaveLength(1);
  });
  it('writes a plan with every prop, marked not for construction', () => {
    const p = newProject();
    const d = solve(p);
    const text = writeDxf(p, d);
    expect(text.match(/\nCIRCLE\n/g)).toHaveLength(d.props.length);
    expect(text).toContain('NOT FOR CONSTRUCTION');
    expect(text.endsWith('EOF\n')).toBe(true);
  });
  it('writes an Excel workbook', async () => {
    const p = newProject();
    const buffer = await writeXlsx(p, solve(p));
    expect(new Uint8Array(buffer).slice(0, 2)).toEqual(new Uint8Array([0x50, 0x4b]));
  });
});
