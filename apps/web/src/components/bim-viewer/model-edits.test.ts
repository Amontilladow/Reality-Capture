import { describe, expect, it } from 'vitest';
import { mergeEdit, toOperations, describeEdit, type PendingEdit } from './model-edits';

const G = 'g'.repeat(22);
const H = 'h'.repeat(22);

describe('mergeEdit', () => {
  it('keeps the latest value per property and attribute', () => {
    let l: PendingEdit[] = [];
    l = mergeEdit(l, { op: 'setProperty', guid: G, key: 'P.A', value: '1' });
    l = mergeEdit(l, { op: 'setProperty', guid: G, key: 'P.A', value: '2' });
    l = mergeEdit(l, { op: 'setProperty', guid: H, key: 'P.A', value: '9' });
    l = mergeEdit(l, { op: 'setAttribute', guid: G, attribute: 'Name', value: 'a' });
    l = mergeEdit(l, { op: 'setAttribute', guid: G, attribute: 'Name', value: 'b' });
    expect(l).toEqual([
      { op: 'setProperty', guid: G, key: 'P.A', value: '2' },
      { op: 'setProperty', guid: H, key: 'P.A', value: '9' },
      { op: 'setAttribute', guid: G, attribute: 'Name', value: 'b' },
    ]);
  });

  it('adds moves together and drops a move that returns to zero', () => {
    let l: PendingEdit[] = mergeEdit([], { op: 'move', guid: G, dx: 0.5, dy: 0, dz: 0 });
    l = mergeEdit(l, { op: 'move', guid: G, dx: 0.25, dy: 1, dz: 0 });
    expect(l).toEqual([{ op: 'move', guid: G, dx: 0.75, dy: 1, dz: 0 }]);
    l = mergeEdit(l, { op: 'move', guid: G, dx: -0.75, dy: -1, dz: 0 });
    expect(l).toEqual([]);
  });

  it("a delete replaces the element's other edits", () => {
    let l: PendingEdit[] = mergeEdit([], { op: 'setProperty', guid: G, key: 'P.A', value: '1' });
    l = mergeEdit(l, { op: 'deleteElement', guid: G });
    expect(l).toEqual([{ op: 'deleteElement', guid: G }]);
  });

  it('an added then removed property leaves nothing to save', () => {
    let l: PendingEdit[] = mergeEdit([], { op: 'setProperty', guid: G, pset: 'P', name: 'N', value: 'x', isNew: true });
    l = mergeEdit(l, { op: 'setProperty', guid: G, key: 'P.N', value: 'y' });
    expect(l).toEqual([{ op: 'setProperty', guid: G, key: 'P.N', value: 'y', isNew: true }]);
    l = mergeEdit(l, { op: 'deleteProperty', guid: G, key: 'P.N' });
    expect(l).toEqual([]);
  });

  it('sends only the operation fields and describes each edit', () => {
    const l: PendingEdit[] = [{ op: 'move', guid: G, dx: 0.5, dy: 0, dz: -0.1, elementName: 'Wall' }, { op: 'setType', guid: G, typeGuid: H, label: 'Block 150' }];
    expect(toOperations(l)).toEqual([{ op: 'move', guid: G, dx: 0.5, dy: 0, dz: -0.1 }, { op: 'setType', guid: G, typeGuid: H }]);
    expect(describeEdit(l[0])).toBe('Moved X +500 mm, Z -100 mm');
    expect(describeEdit(l[1])).toBe('Type changed to Block 150');
  });
});
