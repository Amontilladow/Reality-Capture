// @vitest-environment node
import { inflateSync } from 'node:zlib';
import { describe, it, expect } from 'vitest';
import { buildScanPdf, visualOrder } from './pdf';

const latin = (b: Uint8Array) => Buffer.from(b).toString('latin1');
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

// Every object must start exactly where the cross-reference table says.
function checkXref(pdf: Uint8Array) {
  const text = latin(pdf);
  const startxref = Number(/startxref\n(\d+)/.exec(text)![1]);
  expect(text.slice(startxref, startxref + 4)).toBe('xref');
  const entries = [...text.slice(startxref).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));
  entries.forEach((at, i) => expect(text.slice(at, at + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
  return entries.length;
}

describe('buildScanPdf', () => {
  it('writes one page per image, A4 on the long edge, with a valid cross-reference table', async () => {
    const pdf = await buildScanPdf([{ jpeg, width: 1000, height: 2000 }, { jpeg, width: 2000, height: 1000 }], { title: 'Site (1)' });
    const text = latin(pdf);
    expect(text.startsWith('%PDF-1.5')).toBe(true);
    expect(text).toContain('/Count 2');
    expect(text).toContain('/MediaBox [0 0 420.94 841.89]');
    expect(text).toContain('/MediaBox [0 0 841.89 420.94]');
    expect(text).not.toContain('/Font');
    expect(checkXref(pdf)).toBe(9);
  });

  it('keeps an Arabic title', async () => {
    const pdf = await buildScanPdf([{ jpeg, width: 10, height: 10 }], { title: 'مسح' });
    expect(latin(pdf)).toContain('/Title <FEFF06450633062D>');
  });

  it('puts the read words in an invisible layer, Arabic in visual order', async () => {
    const pdf = await buildScanPdf([{
      jpeg, width: 841.89, height: 595, words: [
        { text: 'Beam', x0: 100, y0: 100, x1: 200, y1: 120 },
        { text: 'جسر', x0: 400, y0: 100, x1: 460, y1: 120, baseline: 115 },
        { text: '  ', x0: 0, y0: 0, x1: 10, y1: 10 },
      ],
    }]);
    const text = latin(pdf);
    expect(text).toContain('BT 3 Tr');
    // 100 px wide, 4 letters, 20 px high: stretched 250%.
    expect(text).toContain('/F0 20 Tf 250 Tz 1 0 0 1 100 475 Tm <004200650061006D0020> Tj');
    expect(text).toContain('/F0 20 Tf 200 Tz 1 0 0 1 400 480 Tm <06310633062C0020> Tj');
    expect(text.match(/ Tj/g)).toHaveLength(2);
    expect(text).toContain('/ToUnicode 6 0 R');
    expect(checkXref(pdf)).toBe(12);
  });

  it('mirrors Arabic words only, keeping marks on their letters and figures the right way round', () => {
    expect(visualOrder('B12')).toBe('B12');
    expect(visualOrder('جسر')).toBe('رسج');
    expect(visualOrder('مُحمد')).toBe('دمحمُ');
    expect(visualOrder('2024م')).toBe('م2024');
    expect(visualOrder('۱۲۳م')).toBe('م۱۲۳'); // Persian and Urdu figures
    expect(visualOrder('عab\u0301')).toBe('ab\u0301ع'); // a Latin letter keeps its mark and its place
  });

  it('stores a black and white page as compressed 1-bit image', async () => {
    const mono = new Uint8Array([0b10101010, 0b01010101]);
    const pdf = await buildScanPdf([{ mono, width: 8, height: 2 }]);
    const text = latin(pdf);
    expect(text).toContain('/ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /FlateDecode');
    const m = /BitsPerComponent 1 \/Filter \/FlateDecode \/Length (\d+) >>\nstream\n/.exec(text)!;
    const at = m.index + m[0].length;
    expect([...inflateSync(pdf.subarray(at, at + Number(m[1])))]).toEqual([...mono]);
  });

  it('refuses an empty document', async () => {
    await expect(buildScanPdf([])).rejects.toThrow('at least one page');
  });
});
