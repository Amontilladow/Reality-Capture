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

// Largest value inside a (2r+1) square window of a small grid (separable running max).
function maxFilter(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let m = 0;
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) m = Math.max(m, src[y * w + k]);
      tmp[y * w + x] = m;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let m = 0;
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) m = Math.max(m, tmp[k * w + x]);
      out[y * w + x] = m;
    }
  }
  return out;
}

// Turns the per-block brightest values into a trustworthy picture of the lighting. A block is trusted when it is
// nearly as bright as the brightest paper around it; blocks inside big dark or coloured areas (title blocks, solid
// fills, hatching) are not paper, so their value is replaced by what the surrounding paper says. Without this, the
// lighting estimate follows those areas and the flattening turns them into pale, washed-out halos.
function trustOf(grid: Float32Array, bw: number, bh: number, low?: Float32Array): Float32Array {
  const reach = Math.max(6, Math.round(Math.max(bw, bh) * 0.2));
  const envelope = maxFilter(grid, bw, bh, reach);
  const trust = new Float32Array(grid.length);
  for (let i = 0; i < grid.length; i++) {
    const ratio = envelope[i] > 0 ? grid[i] / envelope[i] : 1;
    let t = Math.min(1, Math.max(0, (ratio - 0.5) / 0.22));
    // A dimmed block that holds both paper and ink (text, lines) is shadowed paper. A dimmed block that is all one
    // tone is a solid fill, not paper, so it needs to be nearly as bright as the paper around it to be trusted.
    if (low && ratio < 0.85) {
      const variation = grid[i] > 0 ? (grid[i] - low[i]) / grid[i] : 0;
      if (variation < 0.14) t *= Math.min(1, Math.max(0, (ratio - 0.7) / 0.15));
    }
    trust[i] = t;
  }
  return trust;
}

function lightingGrid(grid: Float32Array, bw: number, bh: number, trust: Float32Array): Float32Array {
  // Fill untrusted cells from trusted neighbours, using the smallest window that contains enough of them.
  const weighted = new Float32Array(grid.length);
  for (let i = 0; i < grid.length; i++) weighted[i] = grid[i] * trust[i];
  const filled = new Float32Array(grid);
  const done = new Uint8Array(grid.length);
  for (const r of [2, 4, 8, 16, 32]) {
    const num = boxMean(weighted, bw, bh, r);
    const den = boxMean(trust, bw, bh, r);
    for (let i = 0; i < grid.length; i++) {
      if (!done[i] && den[i] >= 0.12) { filled[i] = num[i] / den[i]; done[i] = 1; }
    }
  }
  const out = new Float32Array(grid.length);
  for (let i = 0; i < grid.length; i++) out[i] = trust[i] * grid[i] + (1 - trust[i]) * (done[i] ? filled[i] : grid[i]);
  return boxMean(out, bw, bh, 1);
}

function blockMaxGrid(gray: Uint8ClampedArray, width: number, height: number): { small: Float32Array; low: Float32Array; bw: number; bh: number; block: number } {
  const block = Math.max(4, Math.round(Math.max(width, height) / 90));
  const bw = Math.ceil(width / block);
  const bh = Math.ceil(height / block);
  const small = new Float32Array(bw * bh);
  const low = new Float32Array(bw * bh);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      let max = 0;
      let min = 255;
      const yEnd = Math.min(height, (by + 1) * block);
      const xEnd = Math.min(width, (bx + 1) * block);
      for (let y = by * block; y < yEnd; y++) {
        for (let x = bx * block; x < xEnd; x++) {
          const v = gray[y * width + x];
          if (v > max) max = v;
          if (v < min) min = v;
        }
      }
      small[by * bw + bx] = max;
      low[by * bw + bx] = min;
    }
  }
  return { small, low, bw, bh, block };
}

function expandGrid(smooth: Float32Array, bw: number, bh: number, block: number, width: number, height: number): Float32Array {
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

// Page background brightness at every pixel for one plane (see lightingGrid for how non-paper areas are ignored).
export function estimateBackground(gray: Uint8ClampedArray, width: number, height: number): Float32Array {
  const { small, low, bw, bh, block } = blockMaxGrid(gray, width, height);
  return expandGrid(lightingGrid(small, bw, bh, trustOf(small, bw, bh, low)), bw, bh, block, width, height);
}

function plane(data: Uint8ClampedArray, width: number, height: number, channel: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height);
  for (let i = channel, p = 0; p < out.length; i += 4, p++) out[p] = data[i];
  return out;
}

// Divide the lighting out of each colour channel by that channel's own background, so uneven light AND the colour
// cast of the light (yellow bulbs, blue shade) are removed together and the paper comes out white.
function flatten(img: Raster): Uint8ClampedArray {
  const { width, height } = img;
  const grids = [0, 1, 2].map((c) => blockMaxGrid(plane(img.data, width, height, c), width, height));
  const { bw, bh, block } = grids[0];
  // One shared decision about which blocks are paper, so all three channels treat a dark or coloured area alike
  // (otherwise a neutral grey fill would pick up a tint).
  const ref = new Float32Array(bw * bh);
  for (let i = 0; i < ref.length; i++) ref[i] = (grids[0].small[i] + grids[1].small[i] + grids[2].small[i]) / 3;
  const lowRef = new Float32Array(bw * bh);
  for (let i = 0; i < lowRef.length; i++) lowRef[i] = (grids[0].low[i] + grids[1].low[i] + grids[2].low[i]) / 3;
  const trust = trustOf(ref, bw, bh, lowRef);
  const bgs = grids.map((g) => expandGrid(lightingGrid(g.small, bw, bh, trust), bw, bh, block, width, height));
  const out = new Uint8ClampedArray(img.data.length);
  for (let i = 0, p = 0; p < bgs[0].length; i += 4, p++) {
    out[i] = clamp(img.data[i] * Math.min(6, 255 / bgs[0][p]));
    out[i + 1] = clamp(img.data[i + 1] * Math.min(6, 255 / bgs[1][p]));
    out[i + 2] = clamp(img.data[i + 2] * Math.min(6, 255 / bgs[2][p]));
    out[i + 3] = 255;
  }
  return out;
}

// Stretch levels so the darkest 0.5% becomes black and the page becomes white, with a gentle curve that darkens the
// mid-tones (so thin text and lines read as ink, not grey) and keeps paper pure white.
function stretchLevels(data: Uint8ClampedArray, low = 0.005, whiteAt = 232, gamma = 1.25): void {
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
  for (let v = 0; v < 256; v++) {
    const t = Math.min(1, Math.max(0, (v - black) / range));
    lut[v] = clamp(255 * Math.pow(t, gamma));
  }
  for (let i = 0; i < data.length; i += 4) {
    data[i] = lut[data[i]];
    data[i + 1] = lut[data[i + 1]];
    data[i + 2] = lut[data[i + 2]];
  }
}

// Pull colours a little further from grey so pen, stamps and markings stay vivid after the flattening.
function boostColour(data: Uint8ClampedArray, amount = 1.25): void {
  for (let i = 0; i < data.length; i += 4) {
    const l = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    data[i] = clamp(l + (data[i] - l) * amount);
    data[i + 1] = clamp(l + (data[i + 1] - l) * amount);
    data[i + 2] = clamp(l + (data[i + 2] - l) * amount);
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
    const v = g[p] > mean[p] * ratio && g[p] > 130 ? 255 : 0;
    out[i] = out[i + 1] = out[i + 2] = v;
    out[i + 3] = 255;
  }
  return out;
}

export function applyScanFilter(img: Raster, filter: ScanFilter): Raster {
  const { width, height } = img;
  if (filter === 'original') return toRaster(width, height, new Uint8ClampedArray(img.data));
  const flat = flatten(img);
  switch (filter) {
    case 'color':
      return toRaster(width, height, flat);
    case 'auto': {
      stretchLevels(flat);
      boostColour(flat);
      sharpen(flat, width, height, 0.8);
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
