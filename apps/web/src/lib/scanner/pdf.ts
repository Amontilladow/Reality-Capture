// Minimal PDF writer for scans: one image per page, plus an invisible text layer when the page has been read by OCR
// (that is what makes the PDF searchable). Avoids adding a PDF library to the web bundle.

export interface PdfWord {
  text: string;
  x0: number; y0: number; x1: number; y1: number; // box in image pixels, origin top-left
  baseline?: number; // image y of the line the letters sit on; the box bottom when unknown
  lineHeight?: number; // pixels; the box height when unknown
}

interface PageBase {
  width: number; // pixels
  height: number;
  words?: PdfWord[];
}
export type PdfPage = PageBase & (
  | { jpeg: Uint8Array }
  // Black and white page: one bit per pixel, rows padded to a byte, 1 = white. Far smaller and sharper than JPEG.
  | { mono: Uint8Array }
);

const LONG_EDGE_PT = 841.89; // A4 long edge; the short edge follows the scan's aspect ratio

const enc = new TextEncoder();

// The glyphless font of Tesseract's PDF output (Apache-2.0): every character maps to one blank glyph, so any script,
// Arabic included, can be selected and searched without embedding a real typeface.
const GLYPHLESS_TTF =
  'AAEAAAAKAIAAAwAgT1MvMlbeyJQAAAEoAAAAYGNtYXAACgA0AAABkAAAAB5nbHlmFSJBJAAAAbgAAAAYaGVhZAt48WUAAACsAAAANmhoZWEMAgQCAAAA5AAAACRobXR4BAAAAAAAAYgAAAAIbG9jYQAMAAAAAAGwAAAABm1heHAABAAFAAABCAAAACBuYW1l8usW2gAAAdAAAABLcG9zdAABAAEAAAIcAAAAIAABAAAAAQAAsJRxEF8PPPUEBwgAAAAAAM+a/G4AAAAA1MOn8gAAAAAEAAgAAAAAEAACAAAAAAAAAAEAAAgA//8AAAQAAAAAAAQAAAEAAAAAAAAAAAAAAAAAAAACAAEAAAACAAQAAQAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAwAAAZAABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUAAQABAAAAAAAAAAAAAAAAAAAAAAAAAAAAR09PRwBAAAAAAAAB//8AAAABAAGAAAAAAAAAAAAAAAAAAAABAAAAAAAABAAAAAAAAAIAAQAAAAAAFAADAAAAAAAUAAYACgAAAAAAAAAAAAAAAAAMAAAAAQAAAAAEAAgAAAMAADEhESEEAPwACAAAAAADACoAAAADAAAABQAWAAAAAQAAAAAABQALABYAAwABBAkABQAWAAAAVgBlAHIAcwBpAG8AbgAgADEALgAwVmVyc2lvbiAxLjAAAAEAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAA=';

function fromBase64(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
}

export async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate');
  const writer = cs.writable.getWriter();
  void writer.write(data as Uint8Array<ArrayBuffer>);
  void writer.close();
  const reader = cs.readable.getReader();
  const parts: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    length += value.length;
  }
  const out = new Uint8Array(length);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

const num = (n: number): string => String(+n.toFixed(2));

function pageSizePt(width: number, height: number): [number, number] {
  const ratio = width / height;
  if (ratio >= 1) return [LONG_EDGE_PT, +(LONG_EDGE_PT / ratio).toFixed(2)];
  return [+(LONG_EDGE_PT * ratio).toFixed(2), LONG_EDGE_PT];
}

function pdfDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
}

function utf16Hex(value: string): string {
  let hex = '';
  for (let i = 0; i < value.length; i++) hex += value.charCodeAt(i).toString(16).padStart(4, '0');
  return hex.toUpperCase();
}

const RIGHT_TO_LEFT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;

// Latin letters and Western, Arabic and Persian/Urdu figures.
const LTR = '[0-9A-Za-z\\u0660-\\u0669\\u06F0-\\u06F9]';
const LTR_RUN = new RegExp(`${LTR}\\p{M}*(?:(?:${LTR}|[\\p{M}.,:/-])*${LTR}\\p{M}*)?`, 'gu');

// A PDF stores what is seen from left to right, and readers turn Arabic back into reading order when they extract it.
// So an Arabic word is written mirrored (vowel marks staying on their letter), with any figures or Latin letters
// inside it left as they are. Checked with the text extraction of Chrome (PDFium), Poppler and pdf.js.
export function visualOrder(word: string): string {
  if (!RIGHT_TO_LEFT.test(word)) return word;
  const reversed = (word.match(/\P{M}\p{M}*|\p{M}+/gu) ?? []).reverse().join('');
  // A run starts and ends on a figure or Latin letter; it is turned back letter by letter, marks staying put.
  return reversed.replace(LTR_RUN, (run) => (run.match(/\P{M}\p{M}*/gu) ?? []).reverse().join(''));
}

// The invisible words of one page, in reading order. Each word is stretched to its own box, so selecting and
// highlighting in a viewer lands on the printed word.
function textLayer(words: PdfWord[], scale: number, pageHeightPt: number): string {
  let out = 'BT 3 Tr\n'; // 3 = invisible
  for (const w of words) {
    const text = w.text.trim();
    const widthPt = (w.x1 - w.x0) * scale;
    if (!text || widthPt <= 0) continue;
    const size = Math.max(1, (w.lineHeight ?? w.y1 - w.y0) * scale);
    const stretch = (100 * widthPt) / (text.length * 0.5 * size); // the glyph is half an em wide
    const y = pageHeightPt - (w.baseline ?? w.y1) * scale;
    // The trailing space keeps words apart when text is copied.
    out += `/F0 ${num(size)} Tf ${num(stretch)} Tz 1 0 0 1 ${num(w.x0 * scale)} ${num(y)} Tm <${utf16Hex(`${visualOrder(text)} `)}> Tj\n`;
  }
  return `${out}ET`;
}

const TO_UNICODE = `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identify-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
1 beginbfrange
<0000> <FFFF> <0000>
endbfrange
endcmap
CMapName currentdict /CMap defineresource pop
end
end`;

export async function buildScanPdf(pages: PdfPage[], opts: { title?: string; now?: Date } = {}): Promise<Uint8Array> {
  if (pages.length === 0) throw new Error('A PDF needs at least one page');
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (part: Uint8Array | string): void => {
    const bytes = typeof part === 'string' ? enc.encode(part) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (id: number, dict: string, stream?: Uint8Array | string): void => {
    offsets[id] = length;
    if (stream === undefined) {
      push(`${id} 0 obj\n<< ${dict} >>\nendobj\n`);
      return;
    }
    const bytes = typeof stream === 'string' ? enc.encode(stream) : stream;
    push(`${id} 0 obj\n<< ${dict} /Length ${bytes.length} >>\nstream\n`);
    push(bytes);
    push('\nendstream\nendobj\n');
  };

  const searchable = pages.some((p) => p.words?.length);
  // Objects: 1 catalog, 2 page tree, 3 info, 4-9 the text font (only when needed), then 3 per page.
  const first = searchable ? 10 : 4;
  const pageObj = (i: number) => first + i * 3;

  push('%PDF-1.5\n');
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  object(1, '/Type /Catalog /Pages 2 0 R');
  object(2, `/Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}]`);
  object(3, `/Producer (M4OS Scan) /Title <FEFF${utf16Hex(opts.title ?? 'Scan')}> /CreationDate (${pdfDate(opts.now ?? new Date())})`);

  if (searchable) {
    const font = fromBase64(GLYPHLESS_TTF);
    const cidToGid = new Uint8Array(65536 * 2);
    for (let i = 1; i < cidToGid.length; i += 2) cidToGid[i] = 1; // every character draws glyph 1
    object(4, '/Type /Font /Subtype /Type0 /BaseFont /GlyphLessFont /Encoding /Identity-H /DescendantFonts [5 0 R] /ToUnicode 6 0 R');
    object(5, '/Type /Font /Subtype /CIDFontType2 /BaseFont /GlyphLessFont /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 7 0 R /CIDToGIDMap 8 0 R /DW 500');
    object(6, '', TO_UNICODE);
    object(7, '/Type /FontDescriptor /FontName /GlyphLessFont /Flags 5 /FontBBox [0 0 500 1000] /ItalicAngle 0 /Ascent 1000 /Descent -1 /CapHeight 1000 /StemV 80 /FontFile2 9 0 R');
    object(8, '/Filter /FlateDecode', await deflate(cidToGid));
    object(9, `/Length1 ${font.length}`, font);
  }

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const [wPt, hPt] = pageSizePt(page.width, page.height);
    const pageId = pageObj(i);
    const text = page.words?.length ? `\n${textLayer(page.words, wPt / page.width, hPt)}` : '';
    const resources = `/XObject << /Im0 ${pageId + 2} 0 R >>${text ? ' /Font << /F0 4 0 R >>' : ''}`;
    object(pageId, `/Type /Page /Parent 2 0 R /MediaBox [0 0 ${wPt} ${hPt}] /Resources << ${resources} >> /Contents ${pageId + 1} 0 R`);
    object(pageId + 1, '', `q ${wPt} 0 0 ${hPt} 0 0 cm /Im0 Do Q${text}`);
    const image = `/Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height}`;
    if ('mono' in page) object(pageId + 2, `${image} /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /FlateDecode`, await deflate(page.mono));
    else object(pageId + 2, `${image} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, page.jpeg);
  }

  const objectCount = pageObj(pages.length) - 1;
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
