// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { buildZip, crc32, packMono } from './export';
import { wordsFromBlocks } from './ocr';

describe('export helpers', () => {
  it('packs black and white pixels into bits, each row on its own byte', () => {
    const px = (v: number) => [v, v, v, 255];
    const data = new Uint8ClampedArray([255, 0, 255].flatMap(px).concat([0, 0, 255].flatMap(px)));
    expect([...packMono(data, 3, 2)]).toEqual([0b10100000, 0b00100000]);
  });

  it('computes the standard CRC-32', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('writes a stored ZIP with UTF-8 names', () => {
    const zip = buildZip([{ name: 'صفحة 1.jpg', data: new Uint8Array([1, 2, 3]) }, { name: 'b.jpg', data: new Uint8Array([4]) }]);
    const view = new DataView(zip.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    const end = zip.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(2);
    expect(view.getUint32(view.getUint32(end + 16, true), true)).toBe(0x02014b50);
    expect(Buffer.from(zip).includes(Buffer.from('صفحة 1.jpg'))).toBe(true);
    // The fields an unzip tool reads, at the positions the ZIP format gives them: local header, then central.
    const first = view.getUint32(end + 16, true);
    for (const [at, date] of [[0, 12], [first, 14]]) {
      expect(view.getUint16(at + date, true)).toBe(0x21);
      expect(view.getUint32(at + date + 2, true)).toBe(crc32(new Uint8Array([1, 2, 3])));
      expect(view.getUint32(at + date + 6, true)).toBe(3);
      expect(view.getUint32(at + date + 10, true)).toBe(3);
      expect(view.getUint16(at + date + 14, true)).toBe(new TextEncoder().encode('صفحة 1.jpg').length);
    }
  });

  it('gives each word the baseline and height of its line', () => {
    const blocks = [{ paragraphs: [{ lines: [{
      bbox: { x0: 0, y0: 10, x1: 100, y1: 40 }, baseline: { x0: 0, y0: 30, x1: 100, y1: 40 },
      words: [{ text: 'a', bbox: { x0: 40, y0: 12, x1: 60, y1: 38 } }],
    }] }] }];
    expect(wordsFromBlocks(blocks)).toEqual([{ text: 'a', x0: 40, y0: 12, x1: 60, y1: 38, baseline: 35, lineHeight: 30 }]);
    expect(wordsFromBlocks(null)).toEqual([]);
  });
});
