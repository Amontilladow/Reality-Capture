import { Logger } from '@nestjs/common';
import { PDFDocument, PDFFont, PageSizes, StandardFonts, rgb } from 'pdf-lib';
import { errorMessage } from '../../../common/exceptions/error-message';

const logger = new Logger('PackageMergedPdf');

// One merged PDF for a whole drawing package (Moe, 24 Dec 2026: "full download for each package ... merged in one
// file ... without any human interference", same idea as the RFI PDF that appends every attachment). The pages are
// the stamped download copies the single "Download PDF" button hands out, so every access rule and stamp still
// applies; this module only stitches them together behind a contents page.
//
// Kept free of the database and storage so it can be tested with plain buffers.

export interface MergedPackagePart {
  drawingNumber: string;
  revisionNumber: string | null;
  title: string | null;
  bytes: Buffer;
}

export interface MergedPackageExclusion {
  label: string;
  reason: string;
}

export interface MergedPackageInput {
  packageName: string;
  projectName?: string | null;
  generatedAt?: Date;
  parts: MergedPackagePart[];
  excluded: MergedPackageExclusion[];
}

export interface MergedPackageResult {
  buffer: Buffer;
  included: number;
  excluded: MergedPackageExclusion[];
}

// The standard PDF fonts only cover Windows-1252. Anything else (Arabic titles, emoji) would make drawText()
// throw, so it is replaced; a title that is mostly unreadable after that is left out rather than shown as "????".
const WIN_ANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');
export function pdfSafeText(text: string): string {
  let out = '';
  for (const ch of text.replace(/[\r\n\t]+/g, ' ')) {
    const c = ch.codePointAt(0) ?? 0;
    out += (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || WIN_ANSI_EXTRA.has(ch) ? ch : '?';
  }
  return out.trim();
}

function readableTitle(title: string | null): string | null {
  if (!title) return null;
  const safe = pdfSafeText(title);
  const unknown = (safe.match(/\?/g) ?? []).length;
  return safe && unknown <= safe.length / 3 ? safe : null;
}

function fitWidth(text: string, font: PDFFont, size: number, max: number): string {
  if (font.widthOfTextAtSize(text, size) <= max) return text;
  let t = text;
  while (t.length > 1 && font.widthOfTextAtSize(`${t}…`, size) > max) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

const [PAGE_W, PAGE_H] = PageSizes.A4;
const MARGIN = 48;
const LINE = 15;
const HEADER_LINES_FIRST = 7; // title block on the first contents page
const LINES_PER_PAGE = Math.floor((PAGE_H - MARGIN * 2) / LINE);
const INK = rgb(0.04, 0.08, 0.11);
const MUTED = rgb(0.29, 0.38, 0.47);
const GOLD = rgb(0.72, 0.55, 0.2);

interface ContentsLine { text: string; page?: number; muted?: boolean; bold?: boolean }

// How many contents pages a list of lines needs (the first page also carries the title block).
function contentsPageCount(lines: number): number {
  const first = LINES_PER_PAGE - HEADER_LINES_FIRST;
  return lines <= first ? 1 : 1 + Math.ceil((lines - first) / LINES_PER_PAGE);
}

export async function buildMergedPackagePdf(input: MergedPackageInput): Promise<MergedPackageResult> {
  const excluded = [...input.excluded];
  // Load every part first: a file pdf-lib cannot read (encrypted, damaged) is moved to the "not included" list
  // instead of failing the whole package.
  const loaded: { part: MergedPackagePart; doc: PDFDocument }[] = [];
  for (const part of input.parts) {
    try {
      // Pooled Buffers can carry a byteOffset pdf-lib does not expect (see attachment-pdf-merge.util.ts).
      const doc = await PDFDocument.load(Uint8Array.from(part.bytes));
      if (doc.getPageCount() === 0) throw new Error('the file has no pages');
      loaded.push({ part, doc });
    } catch (err) {
      excluded.push({ label: partLabel(part), reason: 'the PDF could not be read' });
      logger.warn(`Skipping ${partLabel(part)}: ${errorMessage(err)}`);
    }
  }

  // Contents lines: one per included drawing, then the ones left out with their reason.
  const lines: ContentsLine[] = [];
  const pageCounts = loaded.map(({ doc }) => doc.getPageCount());
  const reserved = contentsPageCount(loaded.length + (excluded.length ? excluded.length + 2 : 0) + 1);
  let next = reserved + 1;
  lines.push({ text: 'Drawing', page: undefined, bold: true });
  loaded.forEach(({ part }, i) => {
    const title = readableTitle(part.title);
    lines.push({ text: `${i + 1}.  ${pdfSafeText(partLabel(part))}${title ? `  ·  ${title}` : ''}`, page: next });
    next += pageCounts[i];
  });
  if (excluded.length) {
    lines.push({ text: '' });
    lines.push({ text: `Not included (${excluded.length})`, bold: true });
    for (const e of excluded) lines.push({ text: pdfSafeText(`${e.label}: ${e.reason}`), muted: true });
  }

  const out = await PDFDocument.create();
  out.setTitle(pdfSafeText(input.packageName) || 'Drawing package');
  out.setProducer('M4OS');
  const bold = await out.embedFont(StandardFonts.HelveticaBold);
  const regular = await out.embedFont(StandardFonts.Helvetica);
  const generated = (input.generatedAt ?? new Date()).toISOString().slice(0, 10);
  const textMax = PAGE_W - MARGIN * 2 - 40;

  let li = 0;
  for (let p = 0; p < reserved; p += 1) {
    const page = out.addPage(PageSizes.A4);
    let y = PAGE_H - MARGIN;
    if (p === 0) {
      page.drawRectangle({ x: MARGIN, y: y - 4, width: 36, height: 3, color: GOLD });
      y -= 26;
      page.drawText(fitWidth(pdfSafeText(input.packageName) || 'Drawing package', bold, 18, PAGE_W - MARGIN * 2), { x: MARGIN, y, size: 18, font: bold, color: INK });
      y -= 22;
      const sub = [input.projectName ? pdfSafeText(input.projectName) : '', `${loaded.length} drawing${loaded.length === 1 ? '' : 's'}`, `Generated ${generated}`]
        .filter(Boolean).join('  ·  ');
      page.drawText(fitWidth(sub, regular, 10.5, PAGE_W - MARGIN * 2), { x: MARGIN, y, size: 10.5, font: regular, color: MUTED });
      y -= LINE * (HEADER_LINES_FIRST - 3);
    }
    const room = p === 0 ? LINES_PER_PAGE - HEADER_LINES_FIRST : LINES_PER_PAGE;
    for (let n = 0; n < room && li < lines.length; n += 1, li += 1) {
      const line = lines[li];
      const font = line.bold ? bold : regular;
      const size = line.bold ? 10.5 : 9.5;
      if (line.text) page.drawText(fitWidth(line.text, font, size, textMax), { x: MARGIN, y, size, font, color: line.muted ? MUTED : INK });
      if (line.bold && li === 0) {
        const label = 'Page';
        page.drawText(label, { x: PAGE_W - MARGIN - bold.widthOfTextAtSize(label, size), y, size, font: bold, color: INK });
      } else if (line.page !== undefined) {
        const num = String(line.page);
        page.drawText(num, { x: PAGE_W - MARGIN - regular.widthOfTextAtSize(num, size), y, size, font: regular, color: MUTED });
      }
      y -= LINE;
    }
  }

  for (const { doc } of loaded) {
    const pages = await out.copyPages(doc, doc.getPageIndices());
    pages.forEach((pg) => out.addPage(pg));
  }

  const bytes = await out.save();
  return { buffer: Buffer.from(bytes), included: loaded.length, excluded };
}

function partLabel(part: Pick<MergedPackagePart, 'drawingNumber' | 'revisionNumber'>): string {
  return `${part.drawingNumber}${part.revisionNumber ? ` Rev ${part.revisionNumber}` : ''}`;
}
