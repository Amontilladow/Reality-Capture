import { describe, expect, it } from 'vitest';
import { designScaffold, newScaffold, scaffoldDxf, scaffoldQuantities, scaffoldXlsx, windPressure, type Scaffold, type ScaffoldDesign } from './scaffold';

const solve = (s: Scaffold) => designScaffold(s) as ScaffoldDesign;
const check = (d: ScaffoldDesign, name: string) => d.checks.find((c) => c.name.startsWith(name))!;

/** Every block confirmed, with the two figures that have no default. */
function confirmedScaffold(): Scaffold {
  const s = newScaffold();
  const ok = { confirmed: true, source: 'test data' };
  return { ...s, loading: { ...s.loading, ...ok }, components: { ...s.components, ...ok }, board: { ...s.board, ...ok }, ties: { ...s.ties, ...ok, anchorAllowable: 4 }, ground: { ...s.ground, ...ok, bearing: 150 } };
}

describe('access scaffold', () => {
  it('computes wind pressure, imposed load per standard and tie force', () => {
    expect(windPressure(38)).toBeCloseTo(0.885, 3);
    const d = solve(newScaffold());
    // 1.5 kN/m2 x 1.8 m x 0.6 m x (1 + 0.5) platforms.
    expect(d.legLive).toBeCloseTo(2.43, 3);
    expect(d.tieForce).toBeCloseTo(0.885 * 1.2 * 0.35 * 14.4, 2);
    expect(d.bays).toBe(17);
    expect(d.tieLevels).toEqual([4, 8, 12]);
  });

  it('never passes unconfirmed values and skips what has no figure', () => {
    const d = solve(newScaffold());
    expect(d.checks.some((c) => c.status === 'PASS')).toBe(false);
    expect(d.overall).toBe('REVIEW REQUIRED');
    expect(check(d, 'Anchors').status).toBe('NOT CHECKED');
    expect(check(d, 'Bearing').status).toBe('NOT CHECKED');
  });

  it('passes confirmed checks but is still not approved', () => {
    const d = solve(confirmedScaffold());
    expect(check(d, 'Standard against').status).toBe('PASS');
    expect(check(d, 'Anchors').status).toBe('PASS');
    expect(check(d, 'Limit on loaded').status).toBe('REVIEW');
    expect(d.overall).toBe('REVIEW REQUIRED');
  });

  it('counts every platform the engineer says is loaded', () => {
    const s = confirmedScaffold();
    const all = solve({ ...s, height: 60, platforms: 25, loading: { ...s.loading, fullPlatforms: 25, halfPlatforms: 0, imposed: 2 } });
    expect(all.legLive).toBeCloseTo(2 * 1.8 * 0.6 * 25, 3);
    expect(check(all, 'Standard against').status).toBe('FAIL');
  });

  it('fails a transom with no intermediate support on a heavy duty platform, and long ties', () => {
    const s = confirmedScaffold();
    expect(check(solve({ ...s, transomSpaces: 1, loading: { ...s.loading, imposed: 3 } }), 'Transom').status).toBe('FAIL');
    expect(check(solve({ ...s, ties: { ...s.ties, horizontal: 5, vertical: 6 } }), 'Tie couplers').status).toBe('FAIL');
    expect(check(solve({ ...s, height: 3, platforms: 2 }), 'Tie levels').status).toBe('FAIL');
  });

  it('fails a plain tube ledger on a long bay with a transom at mid-span', () => {
    const s = confirmedScaffold();
    const d = solve({ ...s, bay: 2.5, ties: { ...s.ties, horizontal: 2.5 } });
    expect(check(d, 'Ledger').status).toBe('FAIL');
    expect(d.overall).toBe('FAIL');
    expect(check(solve(s), 'Ledger').status).toBe('PASS');
  });

  it('rejects impossible input', () => {
    const s = newScaffold();
    expect(designScaffold({ ...s, platforms: 20 })).toHaveProperty('errors');
    expect(designScaffold({ ...s, loading: { ...s.loading, fullPlatforms: 4, halfPlatforms: 1 } })).toHaveProperty('errors');
  });

  it('takes off quantities and writes the drawing and workbook', async () => {
    const s = newScaffold();
    const d = solve(s);
    const boq = scaffoldQuantities(s, d);
    expect(boq.find((b) => b.item === 'Standard')).toMatchObject({ size: '3 m', quantity: 144 });
    expect(boq.find((b) => b.item === 'Anchor')!.quantity).toBe(3 * 10 * 2);
    expect(scaffoldDxf(s, d)).toContain('NOT FOR CONSTRUCTION');
    expect(new Uint8Array(await scaffoldXlsx(s, d)).slice(0, 2)).toEqual(new Uint8Array([0x50, 0x4b]));
  });
});
