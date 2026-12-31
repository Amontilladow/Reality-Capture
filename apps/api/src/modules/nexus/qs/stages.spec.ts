import { credits, DEFAULT_SHARES, earnedFraction } from './stages';

const mark = (stage: 'formwork' | 'rebar' | 'concrete' | 'stripped', partPct = 100) => ({ stage, doneOn: '2026-01-01', partPct });

describe('stage credit', () => {
  it('earns reinforcement on its own, by element type and part done', () => {
    expect(earnedFraction('IFCSLAB', [mark('rebar')], DEFAULT_SHARES)).toBeCloseTo(0.45);
    expect(earnedFraction('IFCCOLUMN', [mark('rebar', 50)], DEFAULT_SHARES)).toBeCloseTo(0.15);
    expect(earnedFraction('IFCSLAB', [mark('formwork'), mark('rebar'), mark('concrete'), mark('stripped')], DEFAULT_SHARES)).toBeCloseTo(1);
  });
  it('pays a single-stage BOQ item in full for its stage and nothing for others', () => {
    expect(credits('IFCWALL', [mark('rebar'), mark('formwork')], DEFAULT_SHARES, 'formwork')).toEqual([{ doneOn: '2026-01-01', fraction: 1 }]);
  });
  it('has starting rows that each add to 100', () => {
    for (const row of Object.values(DEFAULT_SHARES)) expect(Object.values(row).reduce((n, v) => n + v, 0)).toBe(100);
  });
});
