import { describe, it, expect } from 'vitest';
import { buildJpegPdf } from './pdf';

const fakeJpeg = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + 7) & 255);
const text = (b: Uint8Array) => new TextDecoder('latin1').decode(b);

describe('buildJpegPdf', () => {
  it('refuses an empty document', () => {
    expect(() => buildJpegPdf([])).toThrow();
  });

  it('writes a structurally valid PDF whose xref offsets point at the objects', () => {
    const pages = [
      { jpeg: fakeJpeg(500), width: 1000, height: 1400 },
      { jpeg: fakeJpeg(300), width: 1400, height: 1000 },
    ];
    const pdf = buildJpegPdf(pages, { title: 'Site (note) \\ test', now: new Date('2026-12-13T05:00:00Z') });
    const s = text(pdf);
    expect(s.startsWith('%PDF-1.4')).toBe(true);
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(s).toContain('/Count 2');
    expect(s).toContain('/CreationDate (D:20261213050000Z)');
    expect(s).toContain('/Title (Site \\(note\\) \\\\ test)');

    const startxref = Number(/startxref\n(\d+)\n/.exec(s)![1]);
    expect(s.slice(startxref, startxref + 4)).toBe('xref');
    const entries = [...s.slice(startxref).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));
    expect(entries).toHaveLength(9); // catalog, tree, info + 3 per page
    entries.forEach((offset, i) => expect(s.slice(offset, offset + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
  });

  it('sets image stream lengths exactly and embeds the JPEG bytes unchanged', () => {
    const jpeg = fakeJpeg(777);
    const pdf = buildJpegPdf([{ jpeg, width: 10, height: 20 }]);
    const s = text(pdf);
    expect(s).toContain('/Length 777');
    const at = s.indexOf('/DCTDecode');
    const start = s.indexOf('stream\n', at) + 7;
    expect(Array.from(pdf.slice(start, start + 777))).toEqual(Array.from(jpeg));
    expect(s.slice(start + 777, start + 777 + 10)).toBe('\nendstream');
  });

  it('keeps the long edge at A4 and follows each page orientation', () => {
    const s = text(buildJpegPdf([
      { jpeg: fakeJpeg(10), width: 1000, height: 2000 },
      { jpeg: fakeJpeg(10), width: 2000, height: 1000 },
    ]));
    const boxes = [...s.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(boxes).toHaveLength(2);
    expect(boxes[0][1]).toBe(841.89);
    expect(boxes[0][0]).toBeCloseTo(420.95, 0);
    expect(boxes[1][0]).toBe(841.89);
    expect(boxes[1][1]).toBeCloseTo(420.95, 0);
  });
});
