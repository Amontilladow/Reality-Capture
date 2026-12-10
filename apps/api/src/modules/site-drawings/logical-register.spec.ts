import { filterLogicalDrawings, groupLogicalDrawings, type RegisterMember } from './logical-register';

const m = (id: string, key: string, label: string | null, o: Partial<RegisterMember> = {}): RegisterMember => ({
  id, numberKey: key, drawingNumber: key.toUpperCase(), createdAt: new Date('2026-12-01'), updatedAt: new Date('2026-12-01'),
  discipline: null, buildingOrZone: null, floorOrLevel: null, responsibleSubcontractor: null, currentWorkflowStatus: 'UNKNOWN',
  currentIsSuperseded: false, currentRevisionId: label ? `rev-${id}` : null, currentRevisionLabel: label,
  currentRevisionCreatedAt: new Date('2026-12-01'), searchMatch: true, ...o,
});

describe('logical register grouping (Directive 8)', () => {
  it('groups legacy rows of one number into one drawing whose representative holds the newest revision, whatever the source', () => {
    const groups = groupLogicalDrawings([m('a0', 'sd-5729', '00'), m('b1', 'sd-5729', '01'), m('a2', 'sd-5732', '00')]);
    expect(groups).toHaveLength(2);
    const g = groups.find((x) => x.members.length === 2)!;
    expect(g.representative.id).toBe('b1');
  });

  it('keeps different drawing numbers separate', () => {
    expect(groupLogicalDrawings([m('1', 'sd-1', '00'), m('2', 'sd-2', '00'), m('3', 'sd-3', '00')])).toHaveLength(3);
  });

  it('does not guess between ambiguous labels: falls back to the later revision timestamp', () => {
    const older = m('x', 'k', 'P1', { currentRevisionCreatedAt: new Date('2026-12-01') });
    const newer = m('y', 'k', 'REV-A', { currentRevisionCreatedAt: new Date('2026-12-03') });
    expect(groupLogicalDrawings([older, newer])[0].representative.id).toBe('y');
    expect(groupLogicalDrawings([newer, older])[0].representative.id).toBe('y');
  });

  it('prefers a row with a current revision over one without', () => {
    expect(groupLogicalDrawings([m('e', 'k', null), m('f', 'k', '00')])[0].representative.id).toBe('f');
  });

  it('filters and counts apply to groups, in drawing-number order', () => {
    const groups = groupLogicalDrawings([
      m('1', 'b', '00', { discipline: 'ARCH' }), m('2', 'b', '01', { discipline: 'ARCH' }),
      m('3', 'a', '00', { discipline: 'MEP' }),
    ]);
    expect(filterLogicalDrawings(groups, {}).map((g) => g.representative.drawingNumber)).toEqual(['A', 'B']);
    expect(filterLogicalDrawings(groups, { discipline: 'ARCH' })).toHaveLength(1);
  });
});
