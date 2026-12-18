import { PDFDocument, PDFRawStream, PDFArray, PDFName, decodePDFRawStream, rgb, degrees } from 'pdf-lib';
import { siteDrawingOverlay } from '@engineeringos/types';
import { buildStampedDownloadCopy, stampDateLabel } from './drawing-stamp';

// pdf-lib writes standard-font text as hex strings in the page content stream.
const hex = (t: string) => Buffer.from(t, 'latin1').toString('hex').toUpperCase();


// All content-stream text of page 0, decompressed.
async function pageContent(buf: Buffer): Promise<string> {
  const doc = await PDFDocument.load(buf);
  const node = doc.getPages()[0].node;
  const contents = node.lookup(PDFName.of('Contents'));
  const streams = contents instanceof PDFArray ? contents.asArray().map(r => doc.context.lookup(r)) : [contents];
  return streams.map(st => Buffer.from(decodePDFRawStream(st as PDFRawStream).decode()).toString('latin1')).join('\n');
}

async function sample(pages: Array<{ w: number; h: number; rotate?: number }>): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (const p of pages) {
    const page = doc.addPage([p.w, p.h]);
    page.drawRectangle({ x: 20, y: 20, width: p.w - 40, height: p.h - 40, borderColor: rgb(0, 0, 0), borderWidth: 2 });
    if (p.rotate) page.setRotation(degrees(p.rotate));
  }
  return Buffer.from(await doc.save());
}
const approved = siteDrawingOverlay({ workflowStatus: 'APPROVED', isSuperseded: false, documentClassification: 'NONE' as never });
const when = new Date(Date.UTC(2026, 11, 18, 9, 0, 0));

describe('buildStampedDownloadCopy', () => {
  it('returns a valid PDF with the same pages and sizes, original untouched', async () => {
    const original = await sample([{ w: 842, h: 595 }, { w: 2384, h: 1684 }, { w: 595, h: 842, rotate: 90 }]);
    const copy = await buildStampedDownloadCopy(original, approved, when);
    const before = await PDFDocument.load(original);
    const after = await PDFDocument.load(copy);
    expect(after.getPageCount()).toBe(3);
    after.getPages().forEach((p, i) => {
      expect(p.getSize()).toEqual(before.getPages()[i].getSize());
      expect(p.getRotation().angle).toBe(before.getPages()[i].getRotation().angle);
    });
    expect(copy.length).toBeGreaterThan(original.length); // stamp content added
    expect(original.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('carries the stamp wording and the download date as page content', async () => {
    const copy = await buildStampedDownloadCopy(await sample([{ w: 842, h: 595 }]), approved, when);
    const raw = await pageContent(copy);
    expect(raw).toContain(hex('APPROVED'));
    expect(raw).toContain(hex('FOR CONSTRUCTION'));
    expect(raw).toContain(hex('DOWNLOADED 18 DEC 2026'));
  });

  it('uses the same rules as the viewer: under review is yellow UNDER REVIEW', async () => {
    const o = siteDrawingOverlay({ workflowStatus: 'UNDER_REVIEW', isSuperseded: false, documentClassification: 'NONE' as never });
    const raw = await pageContent(await buildStampedDownloadCopy(await sample([{ w: 842, h: 595 }]), o, when));
    expect(raw).toContain(hex('UNDER REVIEW'));
  });

  it('refuses a file that is not a parseable PDF (never returns it unstamped)', async () => {
    await expect(buildStampedDownloadCopy(Buffer.from('not a pdf'), approved, when)).rejects.toThrow();
  });

  it('formats the date label in UTC', () => {
    expect(stampDateLabel(new Date(Date.UTC(2027, 0, 5)))).toBe('DOWNLOADED 05 JAN 2027');
  });
});
