import { revisionFromFilename } from './filename-revision';

describe('revisionFromFilename', () => {
  it.each([
    ['M19-M4C-C0-PW-AX-SD-05729(00)PDF-BS 60&90MIN FIRE RATED SINGLE LEAF STEEL DOOR - ID-212A & ID-212B.pdf', '00'],
    ['1/M19-M4C-C0-PW-AX-SD-05731(00)PDF-NON FIRE RATED SINGLE LEAF STEEL DOOR - 03.330.01.pdf', '00'],
    ['M19-M4C-C0-PW-AX-SD-05740(02)PDF-DOOR.pdf', '02'],
    ['A-101_RevB.pdf', 'B'],
    ['S-200 Rev 03.pdf', '03'],
    ['S-200 - Revision C - GA plan.pdf', 'C'],
    ['E-300 (rev.A).pdf', 'A'],
  ])('reads the revision from %s', (name, expected) => expect(revisionFromFilename(name)).toBe(expected));

  it.each([
    ['A-101 floor plan.pdf'],
    ['drawing (1).pdf'],
    ['Plan (2).pdf'],
    ['M19-M4C-SD-05729.pdf'],
    ['Reviewed schedule.pdf'],
    ['Review of A-101.pdf'],
    ['Door schedule (final).pdf'],
  ])('does not invent a revision for %s', (name) => expect(revisionFromFilename(name)).toBeNull());
});
