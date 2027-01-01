import { plannedFraction, translate, typeKey, uniformMappings } from './buildings';

const el = (ifcGuid: string, name: string) => ({ ifcGuid, ifcType: 'IFCWALL', name });

describe('many buildings', () => {
  it('spreads planned progress between the activity dates', () => {
    expect(plannedFraction('2027-01-01', '2027-01-11', '2027-01-06')).toBeCloseTo(0.5);
    expect(plannedFraction('2027-01-01', '2027-01-11', '2026-12-31')).toBe(0);
    expect(plannedFraction('2027-01-01', '2027-01-11', '2027-02-01')).toBe(1);
    expect(plannedFraction(null, null, '2027-01-01')).toBe(0);
  });
  it('matches element types across buildings and renames building codes', () => {
    expect(typeKey(el('a', 'Basic Wall:Block 200:3451'))).toBe(typeKey(el('b', 'Basic Wall:Block 200:9870')));
    expect(translate('B01-STR-010', 'B01', 'B07')).toBe('B07-STR-010');
    expect(translate('3.1')).toBe('3.1');
  });
  it('copies only types that are linked the same way throughout', () => {
    const elements = [el('a', 'Block:1'), el('b', 'Block:2'), el('c', 'Stone:3'), el('d', 'Stone:4'), el('e', 'Glass:5')];
    const { mappings, mixed } = uniformMappings(elements, [{ ifcGuid: 'a', value: 'X' }, { ifcGuid: 'b', value: 'X' }, { ifcGuid: 'c', value: 'Y' }], typeKey);
    expect([...mappings]).toEqual([['IFCWALL|block', ['X']]]);
    expect(mixed).toBe(1);
  });
});
