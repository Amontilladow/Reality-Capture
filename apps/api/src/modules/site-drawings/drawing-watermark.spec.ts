import { PDFDocument, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { createHash } from 'crypto';
import { buildSupersededViewingCopy } from './drawing-watermark';

async function samplePdf(pages = 3): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([841.89, 595.28]).drawText(`Sheet ${i + 1}`, { x: 50, y: 500, size: 24 });
  return Buffer.from(await doc.save());
}

// Everything a PDF renderer would draw on a page: the decoded content streams, with the hex-encoded
// standard-font strings (<48656c6c6f> Tj) turned back into text.
function pageText(doc: PDFDocument, index: number): string {
  const contents = doc.getPages()[index].node.Contents() as unknown as { asArray?: () => unknown[] };
  const refs = contents.asArray ? contents.asArray() : [contents];
  const raw = refs.map((r) => Buffer.from(decodePDFRawStream(doc.context.lookup(r as never) as PDFRawStream).decode()).toString('latin1')).join('\n');
  return [...raw.matchAll(/<([0-9a-fA-F]+)>\s*Tj/g)].map((m) => Buffer.from(m[1], 'hex').toString('latin1')).join('\n');
}

describe('buildSupersededViewingCopy', () => {
  it('returns a valid PDF with the same page count, never touching the original bytes', async () => {
    const original = await samplePdf(3);
    const before = createHash('sha256').update(original).digest('hex');
    const copy = await buildSupersededViewingCopy(original, { drawingNumber: 'A-101', revisionNumber: '00' });
    expect(createHash('sha256').update(original).digest('hex')).toBe(before); // original untouched
    expect(copy.equals(original)).toBe(false);
    expect((await PDFDocument.load(copy)).getPageCount()).toBe(3);
  });

  it('puts the warning INTO the page content of every page (not an overlay a client could drop)', async () => {
    const copy = await buildSupersededViewingCopy(await samplePdf(2), { drawingNumber: 'A-101', revisionNumber: '00' });
    const doc = await PDFDocument.load(copy);
    for (const i of [0, 1]) {
      const text = pageText(doc, i);
      expect((text.match(/SUPERSEDED/g) ?? []).length).toBeGreaterThanOrEqual(3 + 2); // 3 diagonal stamps + banner top and bottom
      expect(text).toContain('NOT FOR CONSTRUCTION');
      expect(text).toContain('A-101 Rev 00');
      expect(text).toContain(`Sheet ${i + 1}`); // the original drawing content is still there beneath the stamp
    }
  });

  it('fails closed on a file that is not a PDF, so the caller never falls back to the unmarked original', async () => {
    await expect(buildSupersededViewingCopy(Buffer.from('not a pdf at all'), { drawingNumber: 'A-101', revisionNumber: '00' })).rejects.toBeDefined();
  });

  it('neutralises non-ASCII drawing numbers instead of crashing the standard font', async () => {
    await expect(buildSupersededViewingCopy(await samplePdf(1), { drawingNumber: 'ARC-٠١', revisionNumber: 'ب' })).resolves.toBeInstanceOf(Buffer);
  });
});
