// Turning the pages of a scan into files: one optimised PDF, or page images (one JPG, or a ZIP of them).
import { buildScanPdf, type PdfPage, type PdfWord } from './pdf';
import { canvasToBlob, canvasToRaster, renderPage } from './pipeline';
import type { ScanFilter } from './enhance';

export type ExportQuality = 'small' | 'standard' | 'high';
export const EXPORT_QUALITIES: { id: ExportQuality; label: string; edge: number; jpeg: number }[] = [
  { id: 'small', label: 'Small file', edge: 1600, jpeg: 0.7 },
  { id: 'standard', label: 'Standard', edge: 2200, jpeg: 0.82 },
  { id: 'high', label: 'High quality', edge: 2400, jpeg: 0.92 },
];

export interface ExportPage {
  croppedBlob: Blob;
  filter: ScanFilter;
  turns: number;
}

const settings = (quality: ExportQuality) => EXPORT_QUALITIES.find((q) => q.id === quality) ?? EXPORT_QUALITIES[1];

// One bit per pixel, rows padded to a byte, 1 = white. The B&W filter already made every pixel black or white.
export function packMono(data: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const stride = Math.ceil(width / 8);
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4] > 127) out[y * stride + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return out;
}

export type ReadPage = (page: HTMLCanvasElement, index: number) => Promise<PdfWord[]>;

export async function exportPdf(
  pages: ExportPage[],
  opts: { title: string; quality: ExportQuality; read?: ReadPage; onPage?: (index: number) => void },
): Promise<Uint8Array> {
  const { edge, jpeg } = settings(opts.quality);
  const out: PdfPage[] = [];
  for (let i = 0; i < pages.length; i++) {
    opts.onPage?.(i);
    const p = pages[i];
    const canvas = await renderPage(p.croppedBlob, p.filter, p.turns, edge);
    const { width, height } = canvas;
    const words = opts.read ? await opts.read(canvas, i) : undefined;
    if (p.filter === 'bw') out.push({ mono: packMono(canvasToRaster(canvas).data, width, height), width, height, words });
    else out.push({ jpeg: new Uint8Array(await (await canvasToBlob(canvas, jpeg)).arrayBuffer()), width, height, words });
  }
  return buildScanPdf(out, { title: opts.title });
}

export async function exportImages(pages: ExportPage[], baseName: string, quality: ExportQuality, onPage?: (index: number) => void): Promise<File> {
  const { edge, jpeg } = settings(quality);
  const files: { name: string; data: Uint8Array }[] = [];
  for (let i = 0; i < pages.length; i++) {
    onPage?.(i);
    const p = pages[i];
    const blob = await canvasToBlob(await renderPage(p.croppedBlob, p.filter, p.turns, edge), jpeg);
    const name = pages.length === 1 ? `${baseName}.jpg` : `${baseName} page ${String(i + 1).padStart(2, '0')}.jpg`;
    files.push({ name, data: new Uint8Array(await blob.arrayBuffer()) });
  }
  if (files.length === 1) return new File([files[0].data as BlobPart], files[0].name, { type: 'image/jpeg' });
  return new File([buildZip(files) as BlobPart], `${baseName}.zip`, { type: 'application/zip' });
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// A ZIP without compression (JPEGs do not shrink further), with UTF-8 names so Arabic file names survive.
export function buildZip(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const local: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const record = (size: number, fill: (v: DataView) => void): Uint8Array => {
    const bytes = new Uint8Array(size);
    fill(new DataView(bytes.buffer));
    return bytes;
  };
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    // Fields shared by the local and central headers: flags (UTF-8), method (stored), date (1 Jan 1980), crc, sizes, name length.
    const common = (v: DataView, at: number) => {
      v.setUint16(at, 0x0800, true);
      v.setUint16(at + 8, 0x21, true);
      v.setUint32(at + 10, crc, true);
      v.setUint32(at + 14, f.data.length, true);
      v.setUint32(at + 18, f.data.length, true);
      v.setUint16(at + 22, name.length, true);
    };
    const head = record(30, (v) => { v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); common(v, 6); });
    local.push(head, name, f.data);
    central.push(record(46, (v) => {
      v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); v.setUint16(6, 20, true); common(v, 8); v.setUint32(42, offset, true);
    }), name);
    offset += head.length + name.length + f.data.length;
  }
  const centralSize = central.reduce((n, c) => n + c.length, 0);
  const end = record(22, (v) => {
    v.setUint32(0, 0x06054b50, true);
    v.setUint16(8, files.length, true);
    v.setUint16(10, files.length, true);
    v.setUint32(12, centralSize, true);
    v.setUint32(16, offset, true);
  });
  const parts = [...local, ...central, end];
  const out = new Uint8Array(offset + centralSize + end.length);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
