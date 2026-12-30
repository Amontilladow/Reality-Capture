import { STAMP_SCALE, siteDrawingOverlay, type DocumentCategory, type SiteDrawingDocumentClassification, type SiteDrawingWorkflowStatus } from '@engineeringos/types';
import { PDFDocument, PDFFont, PDFPage, StandardFonts, concatTransformationMatrix, popGraphicsState, pushGraphicsState, rgb } from 'pdf-lib';
import { stampDateLabel } from '../site-drawings/drawing-stamp';

// The review-status stamp written onto every page of a drawing that is handed out through a share link, in the
// same top-left format as the in-app viewer (bar above and below, heavy condensed capitals, no fill). The stored
// original is never modified: this returns a separate, new file.

// dateLine: the revision's upload date (Moe, 24 Dec 2026), printed small under the stamp's bottom bar.
export interface StampSpec { lines: string[]; color: string; dateLine?: string }

// The same rule set the in-app viewer and the download stamp use (siteDrawingOverlay in packages/types), so a share
// link can never print a different stamp. The document's category decides the approval wording: only a Site Drawing
// is ever stamped APPROVED FOR CONSTRUCTION.
export function stampForRevision(
  r: { workflowStatus: string; isSuperseded?: boolean; documentClassification?: string },
  documentCategory?: DocumentCategory | null,
  uploadedOn?: Date | null,
): StampSpec {
  const o = siteDrawingOverlay({
    workflowStatus: r.workflowStatus as SiteDrawingWorkflowStatus, isSuperseded: Boolean(r.isSuperseded),
    documentClassification: (r.documentClassification ?? 'CONSTRUCTION') as SiteDrawingDocumentClassification,
  }, documentCategory);
  return { lines: [...o.lines], color: o.color, ...(uploadedOn ? { dateLine: stampDateLabel(uploadedOn) } : {}) };
}

function hexToRgb(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

// Matrix taking "as displayed" coordinates (origin bottom-left of the visible page, y up) into the page's own
// coordinate space, for a page that carries /Rotate and/or a CropBox that does not start at 0,0.
export function displayToUserMatrix(angle: number, w: number, h: number, originX: number, originY: number): [number, number, number, number, number, number] {
  switch (((angle % 360) + 360) % 360) {
    case 90: return [0, 1, -1, 0, originX + h, originY];
    case 180: return [-1, 0, 0, -1, originX + w, originY + h];
    case 270: return [0, -1, 1, 0, originX, originY + w];
    default: return [1, 0, 0, 1, originX, originY];
  }
}

function stampPage(page: PDFPage, spec: StampSpec, font: PDFFont): void {
  const box = page.getCropBox();
  const angle = page.getRotation().angle;
  const quarter = ((angle % 360) + 360) % 360 === 90 || ((angle % 360) + 360) % 360 === 270;
  const vw = quarter ? box.height : box.width; // displayed width/height
  const vh = quarter ? box.width : box.height;

  const margin = Math.max(8, Math.round(vw * 0.015));
  const stampW = Math.round(Math.max(72, Math.min(216, vw * 0.156)) * STAMP_SCALE);
  const barH = Math.max(2, Math.round(stampW * 0.04));
  const gap = Math.round(barH * 2);
  const [headline, subline] = spec.lines;
  const headH = Math.round(stampW * (subline ? 0.3 : 0.34));
  const subH = subline ? Math.round(stampW * 0.14) : 0;
  const textGap = subline ? Math.round(barH * 0.8) : 0;
  const dateH = spec.dateLine ? Math.round(stampW * 0.075) : 0;
  const totalH = barH * 2 + gap * 2 + headH + subH + textGap + dateH * 2.3;
  const scale = Math.min(1, (vh * 0.132 * STAMP_SCALE) / totalH);

  // Wrap the page's own content in q/Q so a clip path or transform it leaves open cannot shift or clip the stamp.
  const ctx = page.doc.context;
  page.node.wrapContentStreams(ctx.register(ctx.stream('q\n')), ctx.register(ctx.stream('\nQ\n')));

  const [a, b, c, d, e, f] = displayToUserMatrix(angle, vw, vh, box.x, box.y);
  const color = hexToRgb(spec.color);
  // Stamp coordinates run top-down from the displayed top-left corner; flip into y-up display space.
  const topY = vh - margin;
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(a, b, c, d, e, f));

  const line = (text: string, size: number, baselineYTop: number) => {
    const natural = font.widthOfTextAtSize(text, size) || 1;
    // Squeeze or stretch horizontally so each line fills the stamp width, like the viewer does.
    const sx = (stampW / natural) * scale;
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(sx, 0, 0, scale, margin, topY - baselineYTop * scale));
    page.drawText(text, { x: 0, y: 0, size, font, color, opacity: 0.92 });
    page.pushOperators(popGraphicsState());
  };

  // The bars start at the left margin.
  const bar = (yTop: number) => page.drawRectangle({ x: margin, y: topY - (yTop + barH) * scale, width: stampW * scale, height: barH * scale, color, opacity: 0.92 });
  bar(0);
  let y = barH + gap;
  line(headline, headH * 1.05, y + headH);
  y += headH;
  if (subline) {
    y += textGap;
    line(subline, subH * 1.05, y + subH);
    y += subH;
  }
  y += gap;
  bar(y);
  if (spec.dateLine) {
    // Natural width (not stretched), like the download stamp's date line.
    const size = dateH * 1.4;
    const w = font.widthOfTextAtSize(spec.dateLine, size) || 1;
    const fit = Math.min(1, stampW / w);
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(fit * scale, 0, 0, fit * scale, margin, topY - (y + barH + dateH * 2) * scale));
    page.drawText(spec.dateLine, { x: 0, y: 0, size, font, color, opacity: 0.85 });
    page.pushOperators(popGraphicsState());
  }
  page.pushOperators(popGraphicsState());
}

export async function buildStatusStampedCopy(original: Buffer, spec: StampSpec): Promise<Buffer> {
  // A file that cannot be parsed throws, and the caller then refuses to serve it rather than hand out an unstamped copy.
  const doc = await PDFDocument.load(original, { ignoreEncryption: true, updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  for (const page of doc.getPages()) stampPage(page, spec, font);
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}
