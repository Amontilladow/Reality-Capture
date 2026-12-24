import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream, degrees } from 'pdf-lib';
import { buildStatusStampedCopy, displayToUserMatrix, stampForRevision } from './drawing-status-stamp';
import { revisionUploadDate } from '../site-drawings/site-drawings.service';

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

describe('stamp isolation from the page content', () => {
  it('wraps the original content in q/Q so an unbalanced clip or transform cannot reach the stamp', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([600, 400]);
    // Deliberately leaves a transform and a clip open (never closed with Q).
    page.node.addContentStream(doc.context.register(doc.context.stream('q 0.1 0 0 0.1 0 0 cm 0 0 10 10 re W n')));
    const stamped = await PDFDocument.load(await buildStatusStampedCopy(Buffer.from(await doc.save()), stampForRevision({ workflowStatus: 'APPROVED' })));
    const contents = stamped.getPage(0).node.Contents() as PDFArray;
    const text = (i: number) => Buffer.from(decodePDFRawStream(contents.lookup(i, PDFRawStream) as PDFRawStream).decode()).toString('latin1');
    const all = [...Array(contents.size()).keys()].map((i) => text(i));
    const at = all.findIndex((t) => t.includes('re W n'));
    expect(all[at - 1].trim()).toBe('q');
    expect(all[at + 1].trim()).toBe('Q');
    // The stamp is drawn after the closing Q, so the open clip and transform cannot touch it.
    expect(all.findIndex((t) => t.includes('cm') && t.includes('gs'))).toBeGreaterThan(at + 1);
  });
});

// Projects Documents Hub, Phase 3: only a Site Drawing is ever stamped APPROVED FOR CONSTRUCTION.
describe('stampForRevision by document category', () => {
  const others = ['MAIN_CONTRACTOR_MATERIAL', 'SUBCONTRACTOR_MATERIAL', 'MAIN_CONTRACTOR_CALCULATION', 'SUBCONTRACTOR_CALCULATION', 'METHOD_STATEMENT'] as const;

  it('keeps the Site Drawing stamp exactly as before, with or without the category', () => {
    expect(stampForRevision({ workflowStatus: 'APPROVED' }, 'SITE_DRAWING')).toEqual({ lines: ['APPROVED', 'FOR CONSTRUCTION'], color: '#06693a' });
    expect(stampForRevision({ workflowStatus: 'APPROVED' }, null)).toEqual(stampForRevision({ workflowStatus: 'APPROVED' }));
  });

  it.each(others)('%s: Code A is APPROVED, Code B is APPROVED WITH COMMENTS, never for construction', (category) => {
    expect(stampForRevision({ workflowStatus: 'APPROVED' }, category)).toEqual({ lines: ['APPROVED'], color: '#06693a' });
    expect(stampForRevision({ workflowStatus: 'APPROVED_FOR_CONSTRUCTION' }, category).lines).toEqual(['APPROVED']);
    expect(stampForRevision({ workflowStatus: 'APPROVED_WITH_COMMENTS' }, category)).toEqual({ lines: ['APPROVED', 'WITH COMMENTS'], color: '#06693a' });
    for (const status of ['APPROVED', 'APPROVED_WITH_COMMENTS', 'APPROVED_FOR_CONSTRUCTION', 'UNDER_REVIEW', 'REVISE_RESUBMIT', 'REJECTED']) {
      expect(stampForRevision({ workflowStatus: status }, category).lines.join(' ')).not.toMatch(/CONSTRUCTION/);
    }
  });

  it.each(others)('%s: the other stamps are the same as for drawings', (category) => {
    for (const status of ['UNDER_REVIEW', 'REVISE_RESUBMIT', 'REJECTED', 'WITHDRAWN', 'UNKNOWN']) {
      expect(stampForRevision({ workflowStatus: status }, category)).toEqual(stampForRevision({ workflowStatus: status }));
    }
    expect(stampForRevision({ workflowStatus: 'APPROVED', isSuperseded: true }, category).lines).toEqual(['SUPERSEDED']);
  });
});

describe('share-link stamp date (Moe, 24 Dec 2026: the upload date, never the download day)', () => {
  it('carries the upload date when one is given, and no date line otherwise', async () => {
    const withDate = stampForRevision({ workflowStatus: 'APPROVED' }, 'SITE_DRAWING', new Date(Date.UTC(2026, 11, 18)));
    expect(withDate.dateLine).toBe('UPLOADED 18 DEC 2026');
    expect(stampForRevision({ workflowStatus: 'APPROVED' }).dateLine).toBeUndefined();
    const stamped = await buildStatusStampedCopy(await blank(842, 595), withDate);
    const page = (await PDFDocument.load(stamped)).getPage(0);
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray ? contents.asArray().map((r) => page.doc.context.lookup(r)) : [contents];
    const raw = streams.filter((s): s is PDFRawStream => s instanceof PDFRawStream).map((s) => Buffer.from(decodePDFRawStream(s).decode()).toString('latin1')).join('\n');
    expect(raw).toContain(Buffer.from('UPLOADED 18 DEC 2026', 'latin1').toString('hex').toUpperCase());
  });
});

describe('revisionUploadDate', () => {
  it('uses the revision row creation time', () => {
    expect(revisionUploadDate({ createdAt: '2026-12-18T09:30:00Z' }).toISOString()).toBe('2026-12-18T09:30:00.000Z');
  });
});
