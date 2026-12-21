// Minimal PDF writer: one JPEG per page, nothing else. Enough for scans, and it
// avoids adding a PDF library to the web bundle.

export interface PdfPage {
  jpeg: Uint8Array;
  width: number; // pixels
  height: number;
}

const LONG_EDGE_PT = 841.89; // A4 long edge; the short edge follows the scan's aspect ratio

const enc = new TextEncoder();

function pageSizePt(width: number, height: number): [number, number] {
  const ratio = width / height;
  if (ratio >= 1) return [LONG_EDGE_PT, +(LONG_EDGE_PT / ratio).toFixed(2)];
  return [+(LONG_EDGE_PT * ratio).toFixed(2), LONG_EDGE_PT];
}

function pdfDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
}

function pdfText(value: string): string {
  // Plain ASCII keeps the string valid without an encoding header.
  return value.replace(/[^\x20-\x7e]/g, '?').replace(/([\\()])/g, '\\$1');
}

export function buildJpegPdf(pages: PdfPage[], opts: { title?: string; now?: Date } = {}): Uint8Array {
  if (pages.length === 0) throw new Error('A PDF needs at least one page');
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (part: Uint8Array | string): void => {
    const bytes = typeof part === 'string' ? enc.encode(part) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  const beginObject = (id: number): void => {
    offsets[id] = length;
    push(`${id} 0 obj\n`);
  };

  // Object numbering: 1 catalog, 2 page tree, 3 info, then 3 objects per page.
  const pageObj = (i: number) => 4 + i * 3;
  push('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');

  beginObject(1);
  push('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  beginObject(2);
  push(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] >>\nendobj\n`);

  beginObject(3);
  push(`<< /Producer (M4OS Scan) /Title (${pdfText(opts.title ?? 'Scan')}) /CreationDate (${pdfDate(opts.now ?? new Date())}) >>\nendobj\n`);

  pages.forEach((page, i) => {
    const [wPt, hPt] = pageSizePt(page.width, page.height);
    const pageId = pageObj(i);
    const contentId = pageId + 1;
    const imageId = pageId + 2;
    const content = `q ${wPt} 0 0 ${hPt} 0 0 cm /Im0 Do Q`;

    beginObject(pageId);
    push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${wPt} ${hPt}] /Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`);

    beginObject(contentId);
    push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`);

    beginObject(imageId);
    push(`<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`);
    push(page.jpeg);
    push('\nendstream\nendobj\n');
  });

  const objectCount = 3 + pages.length * 3;
  const xrefAt = length;
  let xref = `xref\n0 ${objectCount + 1}\n0000000000 65535 f \n`;
  for (let id = 1; id <= objectCount; id++) xref += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  push(xref);
  push(`trailer\n<< /Size ${objectCount + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
