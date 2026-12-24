import { PDFDocument, PageSizes } from 'pdf-lib';
import { buildMergedPackagePdf, pdfSafeText } from './package-merged-pdf';

async function pdfWithPages(n: number): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < n; i += 1) doc.addPage(PageSizes.A3);
  return Buffer.from(await doc.save());
}

describe('buildMergedPackagePdf', () => {
  it('puts a contents page first, then every drawing in the given order', async () => {
    const r = await buildMergedPackagePdf({
      packageName: 'Columns L1',
      projectName: 'Yamm Beach Villas',
      parts: [
        { drawingNumber: 'ST-0001', revisionNumber: '01', title: 'Column layout', bytes: await pdfWithPages(1) },
        { drawingNumber: 'ST-0002', revisionNumber: null, title: 'مخطط الأعمدة', bytes: await pdfWithPages(2) },
      ],
      excluded: [],
    });
    const out = await PDFDocument.load(r.buffer);
    expect(r.included).toBe(2);
    expect(out.getPageCount()).toBe(1 + 1 + 2);
    // Drawing pages keep their own size; the contents page is A4.
    expect(out.getPage(0).getSize().width).toBeCloseTo(PageSizes.A4[0]);
    expect(out.getPage(1).getSize().width).toBeCloseTo(PageSizes.A3[0]);
  });

  it('moves a part that cannot be read to the not-included list instead of failing', async () => {
    const r = await buildMergedPackagePdf({
      packageName: 'Mixed',
      parts: [
        { drawingNumber: 'A-1', revisionNumber: '00', title: null, bytes: Buffer.from('not a pdf') },
        { drawingNumber: 'A-2', revisionNumber: '00', title: null, bytes: await pdfWithPages(1) },
      ],
      excluded: [{ label: 'A-3 Rev 00', reason: 'Only approved copies (Code A or B) can be downloaded.' }],
    });
    expect(r.included).toBe(1);
    expect(r.excluded.map((e) => e.label)).toEqual(['A-3 Rev 00', 'A-1 Rev 00']);
    expect((await PDFDocument.load(r.buffer)).getPageCount()).toBe(2);
  });

  it('adds contents pages when a large package needs them', async () => {
    const one = await pdfWithPages(1);
    const parts = Array.from({ length: 120 }, (_, i) => ({ drawingNumber: `D-${i}`, revisionNumber: '00', title: 'Detail', bytes: one }));
    const r = await buildMergedPackagePdf({ packageName: 'Big', parts, excluded: [] });
    const pages = (await PDFDocument.load(r.buffer)).getPageCount();
    expect(pages).toBeGreaterThan(120 + 1);
    expect(pages).toBeLessThanOrEqual(120 + 4);
  });
});

describe('pdfSafeText', () => {
  it('keeps Latin text and replaces characters the standard fonts cannot draw', () => {
    expect(pdfSafeText('Façade – Rev “B”')).toBe('Façade – Rev “B”');
    expect(pdfSafeText('عمود 1')).toBe('???? 1');
  });
});
