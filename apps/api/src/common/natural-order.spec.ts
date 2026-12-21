import { naturalSorted, naturalCompare } from '@engineeringos/types';

describe('naturalSorted (labels people read in lists and filters)', () => {
  it('orders numbers inside labels by value', () => {
    expect(naturalSorted(['Level 10', 'Level 2', 'Level 1', 'B1', 'Zone 12', 'Zone 3'])).toEqual(
      ['B1', 'Level 1', 'Level 2', 'Level 10', 'Zone 3', 'Zone 12'],
    );
  });

  it('keeps upper and lower case together and accepts any iterable', () => {
    expect(naturalSorted(new Set(['mep', 'ARC', 'Str']))).toEqual(['ARC', 'mep', 'Str']);
    expect(naturalCompare('F2', 'F10')).toBeLessThan(0);
  });
});
