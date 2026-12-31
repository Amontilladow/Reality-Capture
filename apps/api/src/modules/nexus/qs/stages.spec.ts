import { classify, credits, DEFAULT_GROUPS, earnedFraction, withOverrides } from './stages';

const mark = (stage: string, groupKey: string | null = null, partPct = 100) => ({ stage, groupKey, doneOn: '2026-01-01', partPct });
const slab = { ifcType: 'IFCSLAB', name: 'Slab 200' };

describe('stage credit', () => {
  it('earns reinforcement on its own, by element type and part done', () => {
    expect(earnedFraction(slab, [mark('rebar')], DEFAULT_GROUPS)).toBeCloseTo(0.45);
    expect(earnedFraction({ ifcType: 'IFCCOLUMN', name: null }, [mark('rebar', 'column', 50)], DEFAULT_GROUPS)).toBeCloseTo(0.15);
    expect(earnedFraction(slab, ['formwork', 'rebar', 'concrete', 'stripped'].map((s) => mark(s)), DEFAULT_GROUPS)).toBeCloseTo(1);
  });
  it('pays a single-stage BOQ item in full for its stage and nothing for others', () => {
    expect(credits(slab, [mark('rebar'), mark('formwork')], DEFAULT_GROUPS, 'formwork')).toEqual([{ doneOn: '2026-01-01', fraction: 1 }]);
  });
  it('offers each trade its own list', () => {
    expect(classify('mep', { ifcType: 'IFCFLOWSEGMENT', name: 'Rectangular Duct' })).toBe('duct');
    expect(classify('mep', { ifcType: 'IFCPIPESEGMENT', name: null })).toBe('pipe');
    expect(classify('architectural', { ifcType: 'IFCWALL', name: 'Basic Wall:Paint 2mm' })).toBe('paint');
    expect(classify('interior', { ifcType: 'IFCCOVERING', name: 'Ceramic tiles 600' })).toBe('tiling');
    expect(classify('architectural', { ifcType: 'IFCWALL', name: 'Block 200' })).toBe('blockwork');
    expect(classify('structural', { ifcType: 'IFCBEAM', name: 'Steel UB305' })).toBe('steel');
  });
  it('keeps figures saved before stage names were editable', () => {
    const groups = withOverrides([{ groupKey: 'slab', shares: { formwork: 10, rebar: 40, concrete: 45, stripped: 5 } }]);
    expect(earnedFraction(slab, [mark('formwork')], groups)).toBeCloseTo(0.1);
  });
  it('has starting lists that each add to 100', () => {
    for (const g of DEFAULT_GROUPS) expect(g.stages.reduce((n, s) => n + s.share, 0)).toBe(100);
  });
});
