import { describe, expect, it } from 'vitest';
import { design } from './design';
import { newProject } from './presets';
import { profileOf } from './profiles';
import { newScaffold } from './scaffold';
import { applyStandard, scaffoldStandards, slabStandards, wallStandards } from './standards';
import { newWall } from './wall';

const find = <T extends { key: string }>(rows: T[], key: string) => rows.find((r) => r.key === key)!;

describe('standard values', () => {
  it('reads every registered value from new data, unedited', () => {
    const rows = [...slabStandards(newProject()), ...scaffoldStandards(newScaffold()), ...(['single', 'double', 'column'] as const).flatMap((k) => wallStandards(newWall(k)))];
    for (const r of rows) {
      expect(Number.isFinite(r.value), r.key).toBe(true);
      expect(r.value, r.key).toBe(r.standard);
    }
  });

  it('records who edited, asks for confirmation again, and forgets the editor when restored', () => {
    const w = { ...newWall('single'), pressure: { ...newWall('single').pressure, confirmed: true, source: 'x' } };
    const std = find(wallStandards(w), 'pressure.density');
    const edited = applyStandard(w, std, 24, 'A Engineer', '2027-01-01T00:00:00Z');
    expect(edited.pressure.density).toBe(24);
    expect(edited.pressure.confirmed).toBe(false);
    expect(edited.edits).toEqual({ 'pressure.density': { by: 'A Engineer', at: '2027-01-01T00:00:00Z' } });
    const back = applyStandard(edited, find(wallStandards(edited), 'pressure.density'), std.standard, 'B');
    expect(back.edits).toEqual({});
  });

  it('feeds an edited design basis value into the engine', () => {
    const p = newProject();
    const edited = applyStandard(p, find(slabStandards(p), 'profileEdits.constructionLoad'), 2, 'A Engineer');
    expect(profileOf(edited).constructionLoad).toBe(2);
    expect(edited.basis.confirmed).toBe(false);
    const a = design(p), b = design(edited);
    if ('errors' in a || 'errors' in b) throw new Error('design failed');
    expect(b.loads.total).toBeGreaterThan(a.loads.total);
  });
});
