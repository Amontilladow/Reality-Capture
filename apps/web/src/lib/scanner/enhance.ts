// Scan clean-up filters. Pure functions over RGBA pixels so they can be tested
// without a browser; the Scan page feeds them canvas ImageData.
//
// The pipeline is the standard one for document scanners:
//   1. estimate the page background (a local maximum, blurred) so shadows and
//      uneven lighting can be divided out;
//   2. normalise each pixel by that background (page becomes even white);
//   3. optionally stretch the levels, or threshold locally for black-and-white.

export type ScanFilter = 'original' | 'auto' | 'color' | 'grey' | 'bw';

export const SCAN_FILTERS: { id: ScanFilter; label: string; hint: string }[] = [
  { id: 'original', label: 'Original', hint: 'The straightened photo, untouched' },
  { id: 'auto', label: 'Auto', hint: 'Shadows removed, colour kept, sharper text' },
  { id: 'color', label: 'Colour', hint: 'Shadows removed, natural colour' },
  { id: 'grey', label: 'Grey', hint: 'Greyscale with even lighting' },
  { id: 'bw', label: 'B&W', hint: 'Black and white, best for text drawings' },
];

export interface Raster {
  width: number;
  height: number;
  data: Uint8ClampedArray; // RGBA
}

const clamp = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : v);

function luma(data: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height);
  for (let i = 0, p = 0; p < out.length; i += 4, p++) {
    out[p] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
  }
  return out;
}

// Mean over a (2r+1) square window, computed with an integral image.
function boxMean(src: Uint8ClampedArray | Float32Array, width: number, height: number, r: number): Float32Array {
  const w1 = width + 1;
  const integral = new Float64Array(w1 * (height + 1));
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    for (let x = 0; x < width; x++) {
      rowSum += src[y * width + x];
      integral[(y + 1) * w1 + (x + 1)] = integral[y * w1 + (x + 1)] + rowSum;
    }
  }
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(height, y + r + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(width, x + r + 1);
      const sum = integral[y1 * w1 + x1] - integral[y0 * w1 + x1] - integral[y1 * w1 + x0] + integral[y0 * w1 + x0];
      out[y * width + x] = sum / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
}

// Page background brightness at every pixel. Taking the brightest pixel of each
// block removes ink (dark), then a blur smooths the block edges.
export function estimateBackground(gray: Uint8ClampedArray, width: number, height: number): Float32Array {
  const block = Math.max(4, Math.round(Math.max(width, height) / 90));
  const bw = Math.ceil(width / block);
  const bh = Math.ceil(height / block);
  const small = new Float32Array(bw * bh);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      let max = 0;
      const yEnd = Math.min(height, (by + 1) * block);
      const xEnd = Math.min(width, (bx + 1) * block);
      for (let y = by * block; y < yEnd; y++) {
        for (let x = bx * block; x < xEnd; x++) {
          const v = gray[y * width + x];
          if (v > max) max = v;
        }
      }
      small[by * bw + bx] = max;
    }
  }
  const smooth = boxMean(small, bw, bh, 2);
  const bg = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const fy = Math.min(bh - 1, Math.max(0, (y + 0.5) / block - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(bh - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < width; x++) {
      const fx = Math.min(bw - 1, Math.max(0, (x + 0.5) / block - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(bw - 1, x0 + 1);
      const tx = fx - x0;
      const top = smooth[y0 * bw + x0] * (1 - tx) + smooth[y0 * bw + x1] * tx;
      const bottom = smooth[y1 * bw + x0] * (1 - tx) + smooth[y1 * bw + x1] * tx;
      bg[y * width + x] = Math.max(1, top * (1 - ty) + bottom * ty);
    }
  }
  return bg;
}

// Divide the lighting out of every colour channel by the same factor, so hue
// is kept and only brightness is levelled.
function flatten(img: Raster, bg: Float32Array): Uint8ClampedArray {
  const out = new Uint8ClampedArray(img.data.length);
  for (let i = 0, p = 0; p < bg.length; i += 4, p++) {
    const k = 255 / bg[p];
    out[i] = clamp(img.data[i] * k);
    out[i + 1] = clamp(img.data[i + 1] * k);
    out[i + 2] = clamp(img.data[i + 2] * k);
    out[i + 3] = 255;
  }
  return out;
}

// Stretch levels so the darkest 0.5% becomes black and the page becomes white.
function stretchLevels(data: Uint8ClampedArray, low = 0.005, whiteAt = 235): void {
  const hist = new Uint32Array(256);
  let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    hist[(data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8]++;
    n++;
  }
  let acc = 0;
  let black = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= n * low) {
      black = v;
      break;
    }
  }
  // A nearly blank or very bright page has no real dark range; stretching it would turn paper grain into speckles.
  if (whiteAt - black < 40) return;
  const range = whiteAt - black;
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) lut[v] = clamp(((v - black) * 255) / range);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = lut[data[i]];
    data[i + 1] = lut[data[i + 1]];
    data[i + 2] = lut[data[i + 2]];
  }
}

// Light unsharp mask so thin text and linework stay crisp after resampling.
function sharpen(data: Uint8ClampedArray, width: number, height: number, amount = 0.6): void {
  const gray = luma(data, width, height);
  const blur = boxMean(gray, width, height, 1);
  for (let i = 0, p = 0; p < gray.length; i += 4, p++) {
    const d = (gray[p] - blur[p]) * amount;
    data[i] = clamp(data[i] + d);
    data[i + 1] = clamp(data[i + 1] + d);
    data[i + 2] = clamp(data[i + 2] + d);
  }
}

function toRaster(width: number, height: number, data: Uint8ClampedArray): Raster {
  return { width, height, data };
}

function greyFrom(data: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const g = luma(data, width, height);
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0, p = 0; p < g.length; i += 4, p++) {
    out[i] = out[i + 1] = out[i + 2] = g[p];
    out[i + 3] = 255;
  }
  return out;
}

// Local-mean threshold on the flattened page. A pixel counts as ink when it is
// clearly darker than its neighbourhood (a ratio, so hard shadow edges that
// the background estimate only half removes still come out white).
function blackAndWhite(data: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const g = luma(data, width, height);
  const r = Math.max(7, Math.round(Math.max(width, height) / 40));
  const mean = boxMean(g, width, height, r);
  const ratio = 0.86;
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0, p = 0; p < g.length; i += 4, p++) {
    const v = g[p] > mean[p] * ratio && g[p] > 90 ? 255 : 0;
    out[i] = out[i + 1] = out[i + 2] = v;
    out[i + 3] = 255;
  }
  return out;
}

export function applyScanFilter(img: Raster, filter: ScanFilter): Raster {
  const { width, height } = img;
  if (filter === 'original') return toRaster(width, height, new Uint8ClampedArray(img.data));
  const bg = estimateBackground(luma(img.data, width, height), width, height);
  const flat = flatten(img, bg);
  switch (filter) {
    case 'color':
      return toRaster(width, height, flat);
    case 'auto': {
      stretchLevels(flat);
      sharpen(flat, width, height);
      return toRaster(width, height, flat);
    }
    case 'grey': {
      const grey = greyFrom(flat, width, height);
      stretchLevels(grey);
      return toRaster(width, height, grey);
    }
    case 'bw':
      return toRaster(width, height, blackAndWhite(flat, width, height));
    default:
      return toRaster(width, height, flat);
  }
}

// Rotate by a multiple of 90 degrees (clockwise).
export function rotateRaster(img: Raster, quarterTurns: number): Raster {
  const turns = ((quarterTurns % 4) + 4) % 4;
  if (turns === 0) return img;
  const { width: w, height: h, data } = img;
  const outW = turns === 2 ? w : h;
  const outH = turns === 2 ? h : w;
  const out = new Uint8ClampedArray(outW * outH * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let nx: number;
      let ny: number;
      if (turns === 1) { nx = h - 1 - y; ny = x; }
      else if (turns === 2) { nx = w - 1 - x; ny = h - 1 - y; }
      else { nx = y; ny = w - 1 - x; }
      const s = (y * w + x) * 4;
      const d = (ny * outW + nx) * 4;
      out[d] = data[s]; out[d + 1] = data[s + 1]; out[d + 2] = data[s + 2]; out[d + 3] = data[s + 3];
    }
  }
  return { width: outW, height: outH, data: out };
}
