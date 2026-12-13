import type { CornerPoints } from 'scanic';
import { detectPage } from './pipeline';

// Live page finding for the camera view: looks at a small copy of the current frame, so it keeps up on a phone.

export const LIVE_EDGE = 480; // longest side of the frame that is analysed
const MIN_AREA = 0.12; // a page smaller than this share of the frame is probably not the page

export function quadArea(c: CornerPoints): number {
  const pts = [c.topLeft, c.topRight, c.bottomRight, c.bottomLeft];
  let a = 0;
  for (let i = 0; i < 4; i++) { const p = pts[i]; const q = pts[(i + 1) % 4]; a += p.x * q.y - q.x * p.y; }
  return Math.abs(a) / 2;
}

function scaleCorners(c: CornerPoints, kx: number, ky: number): CornerPoints {
  const s = (p: { x: number; y: number }) => ({ x: p.x * kx, y: p.y * ky });
  return { topLeft: s(c.topLeft), topRight: s(c.topRight), bottomRight: s(c.bottomRight), bottomLeft: s(c.bottomLeft) };
}

// Finds the page in the current video frame. Corners are returned in the video's own pixel coordinates, or null.
export async function findPageInFrame(video: HTMLVideoElement, work: HTMLCanvasElement): Promise<CornerPoints | null> {
  const w = video.videoWidth; const h = video.videoHeight;
  if (!w || !h) return null;
  const k = Math.min(1, LIVE_EDGE / Math.max(w, h));
  work.width = Math.round(w * k); work.height = Math.round(h * k);
  const ctx = work.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, work.width, work.height);
  const found = await detectPage(work);
  if (!found.found) return null;
  if (quadArea(found.corners) < MIN_AREA * work.width * work.height) return null;
  // Use the real ratio between the two sizes (the small canvas size is rounded), so corners land on the page edge.
  return scaleCorners(found.corners, w / work.width, h / work.height);
}

// True when two detections are close enough that the page is being held still.
export function isSteady(a: CornerPoints, b: CornerPoints, frameEdge: number, tolerance = 0.02): boolean {
  const limit = frameEdge * tolerance;
  const pairs: [{ x: number; y: number }, { x: number; y: number }][] = [
    [a.topLeft, b.topLeft], [a.topRight, b.topRight], [a.bottomRight, b.bottomRight], [a.bottomLeft, b.bottomLeft],
  ];
  return pairs.every(([p, q]) => Math.hypot(p.x - q.x, p.y - q.y) <= limit);
}
