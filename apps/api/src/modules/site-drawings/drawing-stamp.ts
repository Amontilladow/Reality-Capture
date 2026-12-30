import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont } from 'pdf-lib';
import { STAMP_SCALE, type SiteDrawingOverlay } from '@engineeringos/types';

// A SEPARATE, generated download copy of a CURRENT revision with the same status stamp the viewer paints on screen
// (APPROVED FOR CONSTRUCTION, UNDER REVIEW, ...), plus the date the revision was uploaded to M4OS (Moe, 24 Dec 2026:
// the stamp shows the document's own date, not the day someone downloaded it). The stored original is only read, never
// modified. The stamp is added as new content on top of each page: the drawing's own vector lines, text, fonts and
// images are not re-rendered or re-compressed, so quality is unchanged. Same corner and proportions as the viewer.

function hexToRgb(hex: string) {
  const h = hex.replace('#', '');
  return rgb(parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255);
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
export function stampDateLabel(d: Date): string {
  return `UPLOADED ${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export async function buildStampedDownloadCopy(original: Buffer, overlay: SiteDrawingOverlay, uploadedOn: Date): Promise<Buffer> {
  // An encrypted/owner-locked PDF is still stamped; a file that cannot be parsed throws and the caller refuses
  // the download rather than handing out an unstamped file.
  const doc = await PDFDocument.load(original, { ignoreEncryption: true, updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const color = hexToRgb(overlay.color);
  const dateLine = stampDateLabel(uploadedOn);

  for (const page of doc.getPages()) {
    const { width: w, height: h } = page.getSize();
    const rot = ((page.getRotation().angle % 360) + 360) % 360;
    const vw = rot === 90 || rot === 270 ? h : w; // visual (as displayed) size
    const vh = rot === 90 || rot === 270 ? w : h;
    // visual (u right, v down from the top-left of what the viewer sees) -> page coordinates
    const map = (u: number, v: number): { x: number; y: number } =>
      rot === 90 ? { x: v, y: u } : rot === 180 ? { x: w - u, y: v } : rot === 270 ? { x: w - v, y: h - u } : { x: u, y: h - v };

    const margin = Math.max(8, vw * 0.015);
    const sw = Math.max(72, vw * 0.156) * STAMP_SCALE; // stamp width, like the viewer
    const barH = Math.max(1.2 * STAMP_SCALE, sw * 0.04);
    const gap = barH * 2;
    const [headline, subline] = overlay.lines;
    const headH = sw * (subline ? 0.3 : 0.34);
    const subH = subline ? sw * 0.14 : 0;
    const textGap = subline ? barH * 0.8 : 0;
    const dateH = sw * 0.075;
    const totalH = barH * 2 + gap * 2 + headH + subH + textGap + dateH * 1.6;
    const scale = Math.min(1, (vh * 0.132 * STAMP_SCALE) / totalH);
    const k = scale;

    const S = sw * k; // stamp width after scaling
    const u0 = margin;
    let v = margin;

    const fitSize = (text: string, f: PDFFont, targetW: number, maxH: number) => Math.min(maxH * 1.05, (targetW / f.widthOfTextAtSize(text, 100)) * 100);
    const text = (t: string, size: number, vBase: number, opacity = 0.92) => {
      const p = map(u0, vBase);
      page.drawText(t, { x: p.x, y: p.y, size, font, color, opacity, rotate: degrees(rot) });
    };
    const bar = (vTop: number, thick: number) => {
      const a = map(u0, vTop + thick / 2); const b = map(u0 + S, vTop + thick / 2);
      page.drawLine({ start: a, end: b, thickness: thick, color, opacity: 0.92 });
    };

    bar(v, barH * k);
    v += (barH + gap) * k;
    const hSize = fitSize(headline, font, S, headH * k);
    text(headline, hSize, v + headH * k * 0.92);
    v += headH * k;
    if (subline) {
      v += textGap * k;
      const sSize = fitSize(subline, font, S, subH * k);
      text(subline, sSize, v + subH * k * 0.92);
      v += subH * k;
    }
    v += gap * k;
    bar(v, barH * k);
    v += barH * k;
    // Upload date under the stamp: the document's own date in M4OS, the same on every copy whenever it is downloaded.
    text(dateLine, Math.min(fitSize(dateLine, font, S, dateH * k * 1.4), Math.max(5 * STAMP_SCALE, dateH * k * 1.6)), v + dateH * k * 2.3, 0.85);
  }
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}
