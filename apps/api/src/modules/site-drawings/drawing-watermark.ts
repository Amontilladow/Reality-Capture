import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';

// A SEPARATE, generated viewing copy of a superseded revision. The original
// stored file is never modified or replaced: this function only reads its
// bytes and returns new ones. The watermark is part of the PDF content itself
// (every page), so it is present in whatever the viewer or a browser's own PDF
// renderer shows, and it cannot be removed by editing a frontend overlay.
export const SUPERSEDED_WATERMARK_LINE_1 = 'SUPERSEDED';
export const SUPERSEDED_WATERMARK_LINE_2 = 'NOT FOR CONSTRUCTION';

export async function buildSupersededViewingCopy(
  original: Buffer, info: { drawingNumber: string; revisionNumber: string; line2?: string },
): Promise<Buffer> {
  // Line 2 follows the document's category (supersededWatermarkLine): NOT FOR CONSTRUCTION for a drawing,
  // NOT FOR USE for a material, calculation or method statement.
  const line2 = info.line2 ?? SUPERSEDED_WATERMARK_LINE_2;
  // An encrypted/owner-locked PDF still has to be stamped; a file that cannot be parsed at all throws,
  // and the caller then refuses to serve the revision rather than falling back to the unmarked original.
  const doc = await PDFDocument.load(original, { ignoreEncryption: true, updateMetadata: false });
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const red = rgb(0.78, 0.08, 0.08);
  const band = `${SUPERSEDED_WATERMARK_LINE_1} - ${line2}  |  ${info.drawingNumber} Rev ${info.revisionNumber}`.replace(/[^\x20-\x7e]/g, '?');

  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();
    const short = Math.min(width, height);
    const big = Math.max(24, short * 0.16);
    const small = big * 0.42;
    // Large diagonal stamp, repeated so no single crop of the sheet is clean.
    for (const [fx, fy] of [[0.5, 0.5], [0.25, 0.8], [0.75, 0.2]] as const) {
      const w1 = bold.widthOfTextAtSize(SUPERSEDED_WATERMARK_LINE_1, big);
      const w2 = bold.widthOfTextAtSize(line2, small);
      const angle = 35 * (Math.PI / 180);
      const cx = width * fx; const cy = height * fy;
      const put = (text: string, size: number, w: number, dy: number) => page.drawText(text, {
        x: cx - (w / 2) * Math.cos(angle) + dy * Math.sin(angle), y: cy - (w / 2) * Math.sin(angle) - dy * Math.cos(angle),
        size, font: bold, color: red, opacity: 0.28, rotate: degrees(35),
      });
      put(SUPERSEDED_WATERMARK_LINE_1, big, w1, -big * 0.35);
      put(line2, small, w2, small * 0.9);
    }
    // Opaque banner top and bottom edge, so the warning is legible even where the sheet is dense.
    const bandSize = Math.max(8, Math.min(18, short * 0.018));
    const bandH = bandSize * 1.8;
    for (const y of [height - bandH, 0]) {
      page.drawRectangle({ x: 0, y, width, height: bandH, color: red, opacity: 0.9 });
      page.drawText(band, { x: bandSize, y: y + bandSize * 0.5, size: bandSize, font: bold, color: rgb(1, 1, 1) });
    }
  }
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}
