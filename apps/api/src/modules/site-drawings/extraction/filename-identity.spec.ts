import type { ExtractedDrawingFields } from '@engineeringos/types';
import { identityFromFilename, reconcileWithFilename } from './filename-identity';

const f = (o: Partial<ExtractedDrawingFields>): ExtractedDrawingFields => ({ source: 'embedded_text', confidence: 0.95, ...o });
const NAME = 'P0059-K00555-M4C-RV02-00-SD-ST-000001[00].pdf';

describe('identityFromFilename', () => {
  it('reads the number and the bracketed revision', () => {
    expect(identityFromFilename(NAME)).toEqual({ drawingNumber: 'P0059-K00555-M4C-RV02-00-SD-ST-000001', revisionNumber: '00' });
    expect(identityFromFilename('folder/A-101-X2 [b].pdf')).toEqual({ drawingNumber: 'A-101-X2', revisionNumber: 'B' });
  });
  it('ignores names that do not carry both', () => {
    for (const n of ['drawing.pdf', 'A-101 (1).pdf', 'A-101(00).pdf', 'scan[00].pdf', 'ABCDEFG[00].pdf', 'A-101[toolong].pdf']) expect(identityFromFilename(n)).toBeNull();
  });
});

describe('reconcileWithFilename', () => {
  it('no bracketed name: nothing changes', () => {
    const fields = f({ drawingNumber: 'X-1', revisionNumber: '00' });
    expect(reconcileWithFilename(fields, 'plain.pdf')).toEqual({ fields, reviewNote: null });
  });
  it('sheet and file name agree: sheet kept, no review', () => {
    const fields = f({ drawingNumber: 'P0059-K00555-M4C-RV02-00-SD-ST-000001', revisionNumber: '00' });
    expect(reconcileWithFilename(fields, NAME)).toEqual({ fields, reviewNote: null });
  });
  it('the Reference Drawings table was read instead of the number box: file name wins and review is flagged with the reason', () => {
    const r = reconcileWithFilename(f({ drawingNumber: 'P0059-K00086-LWD-RV14-FL-DG-ST-108500', revisionNumber: '00', drawingTitle: 'EXCAVATION LAYOUT' }), NAME);
    expect(r.fields?.drawingNumber).toBe('P0059-K00555-M4C-RV02-00-SD-ST-000001');
    expect(r.fields?.drawingTitle).toBe('EXCAVATION LAYOUT');
    expect(r.fields?.confidence).toBeLessThanOrEqual(0.4);
    expect(r.reviewNote).toMatch(/108500.*000001/);
  });
  it('nothing read from the sheet: file name fills number and revision for review', () => {
    const r = reconcileWithFilename(null, NAME);
    expect(r.fields).toMatchObject({ drawingNumber: 'P0059-K00555-M4C-RV02-00-SD-ST-000001', revisionNumber: '00' });
    expect(r.reviewNote).toMatch(/file name/);
  });
  it('same number, different revision: file name revision used and flagged', () => {
    const r = reconcileWithFilename(f({ drawingNumber: 'P0059-K00555-M4C-RV02-00-SD-ST-000001', revisionNumber: '01' }), NAME);
    expect(r.fields?.revisionNumber).toBe('00');
    expect(r.reviewNote).toMatch(/revision/);
  });
});
