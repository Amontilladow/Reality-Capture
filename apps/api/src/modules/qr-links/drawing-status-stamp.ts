import { PDFDocument, PDFFont, PDFPage, StandardFonts, concatTransformationMatrix, popGraphicsState, pushGraphicsState, rgb } from 'pdf-lib';

// The review-status stamp written onto every page of a drawing that is handed out through a share link, in the
// same top-left format as the in-app viewer (bar above and below, heavy condensed capitals, no fill). The stored
// original is never modified: this returns a separate, new file.

export interface StampSpec { lines: string[]; color: string }

const COLORS = { green: '#06693a', red: '#dc2626', yellow: '#eab308', black: '#111111', maroon: '#780a45', teal: '#0f766e' } as const;

// Mirrors siteDrawingOverlay() in the web app (siteDrawingDisplay.ts); keep the two in step.
export function stampForRevision(r: { workflowStatus: string; isSuperseded?: boolean; documentClassification?: string }): StampSpec {
  if (r.isSuperseded) return { lines: ['SUPERSEDED'], color: COLORS.maroon };
  if (r.workflowStatus === 'REJECTED' || r.workflowStatus === 'WITHDRAWN') return { lines: ['REJECTED'], color: COLORS.black };
  if (r.workflowStatus === 'REVISE_RESUBMIT') return { lines: ['REVISE &', 'RESUBMIT'], color: COLORS.red };
  if (r.documentClassification === 'AS_BUILT') return { lines: ['AS-BUILT'], color: COLORS.teal };
  if (r.documentClassification === 'FINAL') return { lines: ['FINAL'], color: COLORS.teal };
  if (r.workflowStatus === 'APPROVED' || r.workflowStatus === 'APPROVED_WITH_COMMENTS' || r.workflowStatus === 'APPROVED_FOR_CONSTRUCTION') {
    return { lines: ['APPROVED', 'FOR CONSTRUCTION'], color: COLORS.green };
  }
  return { lines: ['UNDER REVIEW'], color: COLORS.yellow };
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
  const stampW = Math.max(72, Math.min(216, Math.round(vw * 0.156)));
  const barH = Math.max(3, Math.round(stampW * 0.04));
  const gap = Math.round(barH * 2);
  const [headline, subline] = spec.lines;
  const headH = Math.round(stampW * (subline ? 0.3 : 0.34));
  const subH = subline ? Math.round(stampW * 0.14) : 0;
  const textGap = subline ? Math.round(barH * 0.8) : 0;
  const totalH = barH * 2 + gap * 2 + headH + subH + textGap;
  const scale = Math.min(1, (vh * 0.132) / totalH);

  // Wrap the page's own content in q/Q so a clip path or transform it leaves open cannot shift or clip the stamp.
  const ctx = page.doc.context;
  page.node.wrapContentStreams(ctx.register(ctx.stream('q\n')), ctx.register(ctx.stream('\nQ\n')));

  const [a, b, c, d, e, f] = displayToUserMatrix(angle, vw, vh, box.x, box.y);
  const color = hexToRgb(spec.color);
  // Stamp coordinates run top-down from the displayed top-left corner; flip into y-up display space.
  const topY = vh - margin;
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(a, b, c, d, e, f));

  const rect = (x: number, yTop: number, w: number, h: number) =>
    page.drawRectangle({ x, y: topY - (yTop + h) * scale, width: w * scale, height: h * scale, color, opacity: 0.92 });
  const line = (text: string, size: number, baselineYTop: number) => {
    const natural = font.widthOfTextAtSize(text, size) || 1;
    // Squeeze or stretch horizontally so each line fills the stamp width, like the viewer does.
    const sx = (stampW / natural) * scale;
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(sx, 0, 0, scale, margin, topY - baselineYTop * scale));
    page.drawText(text, { x: 0, y: 0, size, font, color, opacity: 0.92 });
    page.pushOperators(popGraphicsState());
  };

  // The bars start at the left margin; shift x by the margin once.
  const mx = margin;
  const bar = (yTop: number) => page.drawRectangle({ x: mx, y: topY - (yTop + barH) * scale, width: stampW * scale, height: barH * scale, color, opacity: 0.92 });
  void rect;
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
  page.pushOperators(popGraphicsState());
}

export async function buildStatusStampedCopy(original: Buffer, spec: StampSpec): Promise<Buffer> {
  // A file that cannot be parsed throws, and the caller then refuses to serve it rather than hand out an unstamped copy.
  const doc = await PDFDocument.load(original, { ignoreEncryption: true, updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  for (const page of doc.getPages()) stampPage(page, spec, font);
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}
