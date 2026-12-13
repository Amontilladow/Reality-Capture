import { describe, it, expect } from 'vitest';
import { applyScanFilter, rotateRaster, type Raster } from './enhance';

// A synthetic "photo of a page": white paper, a lighting gradient from bright
// (right) to dark (left), a cast shadow, and black ink lines.
function fakePage(width = 240, height = 320): Raster {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let light = 0.45 + 0.55 * (x / width); // left side is in shade
      if (y > 200 && y < 250) light *= 0.8; // a band of shadow
      const ink = y % 40 >= 18 && y % 40 < 22 && x > 30 && x < width - 30;
      const v = (ink ? 25 : 245) * light;
      const i = (y * width + x) * 4;
      data[i] = v; data[i + 1] = v; data[i + 2] = v * 0.95; data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

const isInk = (x: number, y: number, w: number) => y % 40 >= 18 && y % 40 < 22 && x > 30 && x < w - 30;

function stats(img: Raster, ink: boolean) {
  let sum = 0, n = 0;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    if (isInk(x, y, img.width) !== ink) continue;
    // skip a margin around the lines so blur at the edges does not count
    if (!ink && y % 40 >= 12 && y % 40 < 28) continue;
    sum += img.data[(y * img.width + x) * 4]; n++;
  }
  return sum / n;
}

describe('scan filters', () => {
  it('original keeps pixels and returns a copy', () => {
    const src = fakePage();
    const out = applyScanFilter(src, 'original');
    expect(out.data).toEqual(src.data);
    expect(out.data).not.toBe(src.data);
  });

  it('removes the lighting gradient and shadow from the paper (colour)', () => {
    const out = applyScanFilter(fakePage(), 'color');
    expect(stats(out, false)).toBeGreaterThan(235);
    const left = out.data[(100 * out.width + 5) * 4];
    const right = out.data[(100 * out.width + out.width - 5) * 4];
    expect(Math.abs(left - right)).toBeLessThan(12);
  });

  it('auto gives white paper and dark ink', () => {
    const out = applyScanFilter(fakePage(), 'auto');
    expect(stats(out, false)).toBeGreaterThan(240);
    expect(stats(out, true)).toBeLessThan(80);
  });

  it('b&w produces only black and white, with ink black and paper white', () => {
    const out = applyScanFilter(fakePage(), 'bw');
    const values = new Set<number>();
    for (let i = 0; i < out.data.length; i += 4) values.add(out.data[i]);
    expect([...values].sort()).toEqual([0, 255]);
    expect(stats(out, false)).toBeGreaterThan(250);
    expect(stats(out, true)).toBeLessThan(10);
  });

  it('grey has equal channels', () => {
    const out = applyScanFilter(fakePage(), 'grey');
    for (let i = 0; i < out.data.length; i += 4) {
      expect(out.data[i]).toBe(out.data[i + 1]);
      expect(out.data[i]).toBe(out.data[i + 2]);
    }
  });
});

describe('near-blank pages', () => {
  it('keeps paper grain white instead of turning it into speckles', () => {
    const w = 120, h = 120;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) { const v = 238 + ((i * 7919) % 5); data[i * 4] = v; data[i * 4 + 1] = v; data[i * 4 + 2] = v; data[i * 4 + 3] = 255; }
    for (const f of ['auto', 'grey'] as const) {
      const out = applyScanFilter({ width: w, height: h, data }, f);
      let dark = 0;
      for (let i = 0; i < out.data.length; i += 4) if (out.data[i] < 200) dark++;
      expect(dark).toBe(0);
    }
  });
});

describe('rotateRaster', () => {
  const px = (r: Raster, x: number, y: number) => r.data[(y * r.width + x) * 4];
  const src: Raster = { width: 3, height: 2, data: new Uint8ClampedArray([
    1, 0, 0, 255, 2, 0, 0, 255, 3, 0, 0, 255,
    4, 0, 0, 255, 5, 0, 0, 255, 6, 0, 0, 255,
  ]) };

  it('rotates clockwise by 90 degrees', () => {
    const r = rotateRaster(src, 1);
    expect([r.width, r.height]).toEqual([2, 3]);
    expect([px(r, 0, 0), px(r, 1, 0), px(r, 0, 1), px(r, 1, 1), px(r, 0, 2), px(r, 1, 2)]).toEqual([4, 1, 5, 2, 6, 3]);
  });

  it('rotates 180 and back to the start after four turns', () => {
    const r = rotateRaster(src, 2);
    expect([px(r, 0, 0), px(r, 2, 1)]).toEqual([6, 1]);
    expect(rotateRaster(rotateRaster(src, 3), 1).data).toEqual(src.data);
    expect(rotateRaster(src, 4)).toBe(src);
  });
});

// Big dark areas (title blocks, solid fills) are not paper. They must stay dark, not be lifted into pale halos.
function pageWithSolidBlock(width = 400, height = 300): Raster {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const light = 0.9 - 0.2 * (x / width);
      const block = x > 230 && x < 380 && y > 40 && y < 150; // solid black rectangle
      const v = (block ? 30 : 235) * light;
      const i = (y * width + x) * 4;
      data[i] = v * 0.9; data[i + 1] = v * 0.97; data[i + 2] = v; data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

describe('scan filters with large dark areas and colour casts', () => {
  const src = pageWithSolidBlock();
  const at = (img: Raster, x: number, y: number) => (y * img.width + x) * 4;

  it('keeps a big solid dark block dark, including its middle, in every cleaning filter', () => {
    for (const f of ['auto', 'color', 'grey'] as const) {
      const out = applyScanFilter(src, f);
      expect(out.data[at(out, 305, 95)], f).toBeLessThan(60);
    }
  });

  it('turns the paper white and removes the colour cast', () => {
    const out = applyScanFilter(src, 'auto');
    const i = at(out, 60, 250);
    expect(out.data[i]).toBeGreaterThan(240);
    expect(out.data[i + 1]).toBeGreaterThan(240);
    expect(out.data[i + 2]).toBeGreaterThan(240);
    expect(Math.abs(out.data[i] - out.data[i + 2])).toBeLessThan(12);
  });
});
