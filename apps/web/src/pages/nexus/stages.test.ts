import { describe, expect, it } from 'vitest';
import type { NexusStageGroup, NexusStageMark } from '@engineeringos/types';
import { allMarked, STAGE_COLORS, stageColoring } from './stages';

const groups: NexusStageGroup[] = [{ key: 'duct', label: 'Ducts', disciplines: ['mep'], stages: [{ key: 'installed', label: 'Installed', share: 80 }, { key: 'tested', label: 'Tested', share: 20 }] }];
const mark = (ifcGuid: string, stage: string, doneOn = '2026-01-10'): NexusStageMark => ({ ifcGuid, stage, groupKey: 'duct', doneOn, partPct: 100, verified: false });
const marks = [mark('a', 'installed'), mark('a', 'tested', '2026-01-20'), mark('b', 'installed')];

describe('stage colours', () => {
  it('shows the furthest stage reached by the date, coloured by its place in the list', () => {
    expect(stageColoring(marks, groups)).toEqual([
      { label: 'Tested', color: STAGE_COLORS[1], guids: ['a'] },
      { label: 'Installed', color: STAGE_COLORS[0], guids: ['b'] },
    ]);
    expect(stageColoring(marks, groups, '2026-01-15')).toEqual([{ label: 'Installed', color: STAGE_COLORS[0], guids: ['a', 'b'] }]);
  });
  it('treats a press as undo only when every element has that stage', () => {
    expect(allMarked(marks, ['a', 'b'], 'installed', 100)).toBe(true);
    expect(allMarked(marks, ['a', 'b'], 'tested', 100)).toBe(false);
    expect(allMarked(marks, ['a'], 'installed', 50)).toBe(false);
  });
});
