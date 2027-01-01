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

// Page detection with scanic's neural corner detector (DocCornerNet, served by M4OS: vite.config.ts, scannerAssets).
// It says how sure it is that there is a page at all; a hand, a sofa or a floor scores near zero, real pages near 1.
export const MODEL_BASE = '/scan-model/v1/'; // bump with scanic-ml: the file is cached for a year
export const MIN_PAGE_SCORE = 0.8;

// `edgeFallback`: if the model cannot be loaded (offline, very old browser), try the classical edge detector. Fine for
// a photo whose borders the person then checks, not for the live outline, which it makes jump about.
export async function detectPage(canvas: HTMLCanvasElement, { edgeFallback = true } = {}): Promise<DetectResult> {
  const none = { corners: fullFrameCorners(canvas.width, canvas.height), found: false };
  try {
    const { scanDocument } = await import('scanic');
    try {
      const ml = await scanDocument(canvas, {
        mode: 'detect', detector: 'ml',
        ml: { assetBaseUrl: new URL(MODEL_BASE, window.location.href).href, minScore: MIN_PAGE_SCORE },
      });
      return ml.success && ml.corners ? { corners: ml.corners, found: true } : none;
    } catch {
      if (!edgeFallback) return none;
      const edges = await scanDocument(canvas, { mode: 'detect', detector: 'classical' });
      return edges.success && edges.corners && edges.isValid !== false ? { corners: edges.corners, found: true } : none;
    }
  } catch {
    return none;
  }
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
  ctx.putImageData(new ImageData(raster.data as Uint8ClampedArray<ArrayBuffer>, raster.width, raster.height), 0, 0);
  return canvas;
}

// Filter + rotate a straightened page. `maxEdge` keeps live previews fast; the
// export passes nothing and gets the page at its stored size (at most MAX_SOURCE_EDGE).
export async function renderPage(croppedBlob: Blob, filter: ScanFilter, quarterTurns: number, maxEdge?: number): Promise<HTMLCanvasElement> {
  const canvas = await decodeToCanvas(croppedBlob, maxEdge ?? MAX_SOURCE_EDGE);
  const filtered = applyScanFilter(canvasToRaster(canvas), filter);
  return rasterToCanvas(rotateRaster(filtered, quarterTurns));
}
