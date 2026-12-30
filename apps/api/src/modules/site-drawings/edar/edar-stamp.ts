import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont } from 'pdf-lib';
import { STAMP_SCALE, type EdarStamp } from '@engineeringos/types';

// The two controlled EDAR stamps (GREEN "M4 ENGINEERING / REVIEWED & RELEASED / RELEASED FOR CONSTRUCTION" with reviewer,
// release date, revision and release reference; AMBER "M4 ENGINEERING / PENDING REVIEW / NOT RELEASED FOR CONSTRUCTION"),
// written onto a SEPARATE generated copy of the drawing. The stored consultant-approved original is only read, never
// modified or overwritten. Drawn as new content on top of every page (top-left, like the existing stamps), in the page's
// displayed orientation, so rotated sheets read correctly. The drawing's own content is not re-rendered.

function hexToRgb(hex: string) {
  const h = hex.replace('#', '');
  return rgb(parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255);
}

export async function buildEdarStampedCopy(original: Buffer, stamp: EdarStamp, footer?: string | null): Promise<Buffer> {
  // A file that cannot be parsed throws, and the caller refuses to serve it (never an unstamped fallback).
  const doc = await PDFDocument.load(original, { ignoreEncryption: true, updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const color = hexToRgb(stamp.color);
  const white = rgb(1, 1, 1);

  for (const page of doc.getPages()) {
    const { width: w, height: h } = page.getSize();
    const rot = ((page.getRotation().angle % 360) + 360) % 360;
    const vw = rot === 90 || rot === 270 ? h : w;
    const vh = rot === 90 || rot === 270 ? w : h;
    // visual coordinates (u right, v down from the displayed top-left) -> page coordinates
    const map = (u: number, v: number) =>
      rot === 90 ? { x: v, y: u } : rot === 180 ? { x: w - u, y: v } : rot === 270 ? { x: w - v, y: h - u } : { x: u, y: h - v };

    const margin = Math.max(8, vw * 0.015);
    let sw = Math.max(110, vw * 0.2) * STAMP_SCALE; // stamp width
    const pad = sw * 0.045;
    const headH = sw * 0.115; // line 1 and 2
    const line3H = sw * 0.075;
    const detH = sw * 0.05;
    const gap = sw * 0.025;
    let total = pad * 2 + headH * 2 + line3H + gap * 3 + stamp.details.length * (detH + gap * 0.6) + (footer ? detH + gap : 0);
    const k = Math.min(1, (vh * 0.24 * STAMP_SCALE) / total);
    sw *= k; total *= k;

    const fit = (text: string, f: PDFFont, targetW: number, maxH: number) => Math.min(maxH, (targetW / f.widthOfTextAtSize(text, 100)) * 100);
    const text = (t: string, f: PDFFont, size: number, u: number, vBase: number, c = color, opacity = 0.95) => {
      const p = map(u, vBase);
      page.drawText(t, { x: p.x, y: p.y, size, font: f, color: c, opacity, rotate: degrees(rot) });
    };

    // White backing so the stamp reads on dense drawings, then a coloured double border.
    const corners = [map(margin, margin), map(margin + sw, margin), map(margin + sw, margin + total), map(margin, margin + total)];
    const xs = corners.map((c) => c.x); const ys = corners.map((c) => c.y);
    const box = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
    page.drawRectangle({ ...box, color: white, opacity: 0.88 });
    page.drawRectangle({ ...box, borderColor: color, borderWidth: Math.max(1, sw * 0.018), opacity: 0, borderOpacity: 0.95 });
    const inset = sw * 0.03;
    page.drawRectangle({ x: box.x + inset, y: box.y + inset, width: box.width - inset * 2, height: box.height - inset * 2, borderColor: color, borderWidth: Math.max(0.5, sw * 0.006), opacity: 0, borderOpacity: 0.9 });

    const inner = sw - pad * 2 * k;
    const u0 = margin + pad * k;
    let v = margin + pad * k;
    const [l1, l2, l3] = stamp.lines;
    v += headH * k; text(l1, font, fit(l1, font, inner, headH * k), u0, v - headH * k * 0.12);
    v += gap * k;
    v += headH * k; text(l2, font, fit(l2, font, inner, headH * k), u0, v - headH * k * 0.12);
    v += gap * k;
    // Third line on a solid band, white text: the construction instruction cannot be missed.
    const bandTop = v; const bandH = line3H * k * 1.3;
    const b = [map(u0 - pad * k * 0.4, bandTop), map(u0 + inner + pad * k * 0.4, bandTop + bandH)];
    page.drawRectangle({ x: Math.min(b[0].x, b[1].x), y: Math.min(b[0].y, b[1].y), width: Math.abs(b[1].x - b[0].x), height: Math.abs(b[1].y - b[0].y), color, opacity: 0.95 });
    text(l3, font, fit(l3, font, inner * 0.96, line3H * k), u0 + inner * 0.02, bandTop + bandH * 0.78, white, 1);
    v = bandTop + bandH + gap * k;
    for (const d of stamp.details) {
      v += detH * k;
      text(d, regular, fit(d, regular, inner, detH * k), u0, v);
      v += gap * 0.6 * k;
    }
    if (footer) {
      v += detH * k;
      text(footer, regular, fit(footer, regular, inner, detH * k * 0.9), u0, v, color, 0.85);
    }
  }
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}
