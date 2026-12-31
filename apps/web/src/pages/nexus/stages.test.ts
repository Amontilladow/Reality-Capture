import { describe, expect, it } from 'vitest';
import { allMarked, stageGroups } from './stages';

const mark = (ifcGuid: string, stage: 'formwork' | 'rebar' | 'concrete', doneOn = '2026-01-10') => ({ ifcGuid, stage, doneOn, partPct: 100, verified: false });
const marks = [mark('a', 'rebar'), mark('a', 'concrete', '2026-01-20'), mark('b', 'rebar')];
const guidsOf = (date: string | undefined, stage: string) => stageGroups(marks, date).find((g) => g.stage === stage)!.guids;

describe('stage colours', () => {
  it('shows the furthest stage reached by the date', () => {
    expect(guidsOf(undefined, 'concrete')).toEqual(['a']);
    expect(guidsOf(undefined, 'rebar')).toEqual(['b']);
    expect(guidsOf('2026-01-15', 'rebar')).toEqual(['a', 'b']);
  });
  it('treats a press as undo only when every selected element has that stage', () => {
    expect(allMarked(marks, ['a', 'b'], 'rebar', 100)).toBe(true);
    expect(allMarked(marks, ['a', 'b'], 'concrete', 100)).toBe(false);
    expect(allMarked(marks, ['a'], 'rebar', 50)).toBe(false);
  });
});
