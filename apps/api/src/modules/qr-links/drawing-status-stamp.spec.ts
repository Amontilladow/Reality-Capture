import { PDFDocument, degrees } from 'pdf-lib';
import { buildStatusStampedCopy, displayToUserMatrix, stampForRevision } from './drawing-status-stamp';

const blank = async (w: number, h: number, rotate = 0) => {
  const doc = await PDFDocument.create();
  doc.addPage([w, h]).setRotation(degrees(rotate));
  doc.addPage([w, h]).setRotation(degrees(rotate));
  return Buffer.from(await doc.save());
};

describe('stampForRevision', () => {
  const rev = (workflowStatus: string, extra: Record<string, unknown> = {}) => stampForRevision({ workflowStatus, ...extra });

  it('maps the five review codes to the approved stamps and colours', () => {
    expect(rev('APPROVED')).toEqual({ lines: ['APPROVED', 'FOR CONSTRUCTION'], color: '#06693a' });
    expect(rev('APPROVED_WITH_COMMENTS')).toEqual({ lines: ['APPROVED', 'FOR CONSTRUCTION'], color: '#06693a' });
    expect(rev('REVISE_RESUBMIT')).toEqual({ lines: ['REVISE &', 'RESUBMIT'], color: '#dc2626' });
    expect(rev('UNDER_REVIEW')).toEqual({ lines: ['UNDER REVIEW'], color: '#eab308' });
    expect(rev('REJECTED')).toEqual({ lines: ['REJECTED'], color: '#111111' });
  });

  it('maps legacy values like the viewer does, and lets superseded and final/as-built win', () => {
    expect(rev('UNKNOWN').lines).toEqual(['UNDER REVIEW']);
    expect(rev('WITHDRAWN').lines).toEqual(['REJECTED']);
    expect(rev('APPROVED_FOR_CONSTRUCTION').color).toBe('#06693a');
    expect(rev('APPROVED', { documentClassification: 'AS_BUILT' })).toEqual({ lines: ['AS-BUILT'], color: '#0f766e' });
    expect(rev('APPROVED', { documentClassification: 'FINAL' }).lines).toEqual(['FINAL']);
    expect(rev('APPROVED', { isSuperseded: true })).toEqual({ lines: ['SUPERSEDED'], color: '#780a45' });
  });
});

describe('displayToUserMatrix', () => {
  // Apply the matrix to a displayed point and return the page-space point.
  const map = (m: number[], x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

  it('puts the displayed top-left corner at the right spot for every page rotation', () => {
    // A 600 wide x 400 high (unrotated) page. Displayed size is swapped for 90/270.
    expect(map(displayToUserMatrix(0, 600, 400, 0, 0), 0, 400)).toEqual([0, 400]); // top-left of the page
    expect(map(displayToUserMatrix(90, 400, 600, 0, 0), 0, 600)).toEqual([0, 0]); // page rotated clockwise: its bottom-left shows top-left
    expect(map(displayToUserMatrix(180, 600, 400, 0, 0), 0, 400)).toEqual([600, 0]);
    expect(map(displayToUserMatrix(270, 400, 600, 0, 0), 0, 600)).toEqual([600, 400]);
  });

  it('honours a crop box that does not start at the origin', () => {
    expect(map(displayToUserMatrix(0, 500, 320, 100, 80), 0, 320)).toEqual([100, 400]);
  });
});

describe('buildStatusStampedCopy', () => {
  const spec = stampForRevision({ workflowStatus: 'APPROVED' });

  it('returns a new, valid PDF with every page still present, larger than the original', async () => {
    const original = await blank(842, 595);
    const stamped = await buildStatusStampedCopy(original, spec);
    expect(stamped.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await PDFDocument.load(stamped)).getPageCount()).toBe(2);
    expect(stamped.length).toBeGreaterThan(original.length);
    expect(stamped.equals(original)).toBe(false);
  });

  it('copes with rotated pages and refuses a file that is not a PDF', async () => {
    for (const rotate of [90, 180, 270]) {
      expect((await PDFDocument.load(await buildStatusStampedCopy(await blank(595, 842, rotate), spec))).getPageCount()).toBe(2);
    }
    await expect(buildStatusStampedCopy(Buffer.from('not a pdf at all'), spec)).rejects.toBeDefined();
  });
});
