// Browser-side steps of the scanner: decode a photo, find the page, straighten
// it, and turn the result into a JPEG. Everything runs on the device; no image
// is sent anywhere. Pages are kept as compressed JPEG blobs between steps so a
// 30-page scan does not hold 30 full bitmaps in memory.

import type { CornerPoints } from 'scanic';
import { applyScanFilter, rotateRaster, type Raster, type ScanFilter } from './enhance';

export const MAX_SOURCE_EDGE = 2400; // longest side kept from a photo
export const JPEG_QUALITY = 0.88;

export type { CornerPoints };

export function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

export function canvasToBlob(canvas: HTMLCanvasElement, quality = JPEG_QUALITY): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not encode the image'))), 'image/jpeg', quality);
  });
}

// Decode a picked or captured file, honouring camera orientation, and scale it
// down so the longest side is at most MAX_SOURCE_EDGE.
export async function decodeToCanvas(file: Blob, maxEdge = MAX_SOURCE_EDGE): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const canvas = makeCanvas(bitmap.width * scale, bitmap.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is not available in this browser');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    bitmap.close();
  }
}

export function fullFrameCorners(width: number, height: number): CornerPoints {
  return {
    topLeft: { x: 0, y: 0 },
    topRight: { x: width - 1, y: 0 },
    bottomRight: { x: width - 1, y: height - 1 },
    bottomLeft: { x: 0, y: height - 1 },
  };
}

export interface DetectResult {
  corners: CornerPoints;
  found: boolean;
}

// Automatic page detection (classical edge detector, runs locally; the
// optional online ML model is never used).
export async function detectPage(canvas: HTMLCanvasElement): Promise<DetectResult> {
  const { scanDocument } = await import('scanic');
  try {
    const result = await scanDocument(canvas, { mode: 'detect', detector: 'classical' });
    if (result.success && result.corners && result.isValid !== false) return { corners: result.corners, found: true };
  } catch {
    // fall through to the full-frame fallback
  }
  return { corners: fullFrameCorners(canvas.width, canvas.height), found: false };
}

// Pull each corner a little toward the centre so the dark table edge that the
// detector often includes is cut off. Used for automatic detection only; corners
// the person drags themselves are applied exactly.
export function insetCorners(c: CornerPoints, fraction: number): CornerPoints {
  const cx = (c.topLeft.x + c.topRight.x + c.bottomRight.x + c.bottomLeft.x) / 4;
  const cy = (c.topLeft.y + c.topRight.y + c.bottomRight.y + c.bottomLeft.y) / 4;
  const pull = (p: { x: number; y: number }) => ({ x: p.x + (cx - p.x) * fraction, y: p.y + (cy - p.y) * fraction });
  return { topLeft: pull(c.topLeft), topRight: pull(c.topRight), bottomRight: pull(c.bottomRight), bottomLeft: pull(c.bottomLeft) };
}

// Straighten the page: perspective-correct the quad into a flat rectangle.
export async function cropToCanvas(source: HTMLCanvasElement, corners: CornerPoints, insetFraction = 0): Promise<HTMLCanvasElement> {
  const { extractDocument } = await import('scanic');
  const result = await extractDocument(source, insetFraction > 0 ? insetCorners(corners, insetFraction) : corners, { output: 'canvas' });
  if (!result.success || !result.output) throw new Error(result.message || 'Could not straighten the page');
  return result.output as HTMLCanvasElement;
}

export function canvasToRaster(canvas: HTMLCanvasElement): Raster {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas is not available in this browser');
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { width: image.width, height: image.height, data: image.data };
}

export function rasterToCanvas(raster: Raster): HTMLCanvasElement {
  const canvas = makeCanvas(raster.width, raster.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available in this browser');
  ctx.putImageData(new ImageData(new Uint8ClampedArray(raster.data), raster.width, raster.height), 0, 0);
  return canvas;
}

function downscale(canvas: HTMLCanvasElement, maxEdge: number): HTMLCanvasElement {
  const scale = Math.min(1, maxEdge / Math.max(canvas.width, canvas.height));
  if (scale === 1) return canvas;
  const out = makeCanvas(canvas.width * scale, canvas.height * scale);
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available in this browser');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(canvas, 0, 0, out.width, out.height);
  return out;
}

// Filter + rotate a straightened page. `maxEdge` keeps live previews fast; the
// export uses full size.
export async function renderPage(croppedBlob: Blob, filter: ScanFilter, quarterTurns: number, maxEdge?: number): Promise<HTMLCanvasElement> {
  let canvas = await decodeToCanvas(croppedBlob, maxEdge ?? MAX_SOURCE_EDGE);
  canvas = downscale(canvas, maxEdge ?? MAX_SOURCE_EDGE);
  const filtered = applyScanFilter(canvasToRaster(canvas), filter);
  return rasterToCanvas(rotateRaster(filtered, quarterTurns));
}
