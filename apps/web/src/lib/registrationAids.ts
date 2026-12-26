// Aids for picking registration points accurately, and for saying how far the result can be trusted.
import * as THREE from 'three';
import { fitPlanToModel, planToModel, type PlanTransform, type RegistrationPoint } from '@engineeringos/types';

/** How close to the cursor, in screen pixels, a corner must be to be picked. */
export const SNAP_PIXELS = 10;
/** Two corners closer than this on screen cannot be told apart by a click. */
export const APART_PIXELS = 14;
/** Largest acceptable distance between a picked point and where the fit puts it. */
export const TOLERANCE_M = 0.05;
/** The points must span at least this share of the building's footprint diagonal. */
export const MIN_SPREAD = 0.3;
/** Picks closer together than this in the model are the same place and cannot check each other. */
export const SAME_PLACE_M = 1;

/** A point that still needs a click on the model: none yet, or one between corners that could not be told apart. */
export const unresolved = (p: { model?: { snapped?: boolean | 'crowded' } }) => !p.model || p.model.snapped === 'crowded';

/**
 * The model corner under the cursor, null when there is none, or 'crowded' when another corner is so close on screen
 * that choosing would be a guess. Everything is compared in screen pixels, so zoom and window size change only how
 * far apart the corners look. Registration uses the horizontal position, so corners are compared at the clicked
 * height. `vertices` are x, y, z triples of every visible corner candidate; `toScreen` gives canvas pixels.
 */
export function snapToCorner(
  vertices: ArrayLike<number>,
  hit: { x: number; y: number; z: number },
  cursor: { x: number; y: number },
  toScreen: (p: THREE.Vector3) => { x: number; y: number },
): { x: number; y: number; z: number } | 'crowded' | null {
  const corner = new THREE.Vector3();
  const seen: { x: number; z: number; sx: number; sy: number }[] = [];
  let best: (typeof seen)[number] | null = null;
  let bestPixels = SNAP_PIXELS;
  for (let i = 0; i < vertices.length; i += 3) {
    const x = vertices[i];
    const z = vertices[i + 2];
    const s = toScreen(corner.set(x, hit.y, z));
    const pixels = Math.hypot(s.x - cursor.x, s.y - cursor.y);
    if (pixels > SNAP_PIXELS + APART_PIXELS) continue;
    const entry = { x, z, sx: s.x, sy: s.y };
    seen.push(entry);
    if (pixels <= bestPixels) { bestPixels = pixels; best = entry; }
  }
  if (!best) return null;
  const chosen = best;
  // Vertices within 1 cm of each other in plan are the same corner.
  const rival = seen.some((c) => Math.hypot(c.x - chosen.x, c.z - chosen.z) > 0.01 && Math.hypot(c.sx - chosen.sx, c.sy - chosen.sy) < APART_PIXELS);
  return rival ? 'crowded' : { x: chosen.x, y: hit.y, z: chosen.z };
}

const distance = (fit: PlanTransform, p: RegistrationPoint) => {
  const q = planToModel(fit, p.planX, p.planY);
  return Math.hypot(q.x - p.model.x, q.z - p.model.z);
};

/** Distance in metres between where each plan point lands and the model point picked for it. */
export function residuals(fit: PlanTransform, points: RegistrationPoint[]): number[] {
  return points.map((p) => distance(fit, p));
}

export interface RegistrationQuality {
  residuals: number[];
  maxM: number;
  /** Reasons to ask before saving. Empty means the points agree with each other, not that they are right. */
  warnings: string[];
}

/**
 * Least squares spreads one bad point's error over all of them, so a residual can look small while that point is far
 * out. Each point is therefore also predicted from the others alone.
 */
export function assessRegistration(fit: PlanTransform, points: RegistrationPoint[], footprintM?: number): RegistrationQuality {
  const off = residuals(fit, points);
  const maxM = Math.max(...off);
  const warnings: string[] = [];
  if (points.length === 2) {
    warnings.push('Only two points: they always fit exactly, so nothing checks them. Add a third point.');
  } else {
    const places: RegistrationPoint[] = [];
    for (const p of points) if (places.every((q) => Math.hypot(p.model.x - q.model.x, p.model.z - q.model.z) >= SAME_PLACE_M)) places.push(p);
    if (places.length < 3) warnings.push('The points mark fewer than three different places, so nothing checks them. Add a point somewhere else.');
    const over = off.flatMap((r, i) => (r > TOLERANCE_M ? [`point ${i + 1} (${r.toFixed(2)} m)`] : []));
    if (over.length) warnings.push(`Poor alignment: more than ${TOLERANCE_M} m out at ${over.join(', ')}.`);
    let worst = { m: 0, i: 0 };
    points.forEach((p, i) => {
      try {
        const m = distance(fitPlanToModel(points.filter((_, j) => j !== i), fit.pageAspect), p);
        if (m > worst.m) worst = { m, i };
      } catch {
        // The other points are too close together to predict this one; the spread warning covers it.
      }
    });
    if (worst.m > TOLERANCE_M) {
      warnings.push(`The points disagree: without point ${worst.i + 1}, the others put it ${worst.m.toFixed(2)} m away. Check the points, or add a fourth.`);
    }
  }
  if (footprintM) {
    let span = 0;
    for (const a of points) for (const b of points) span = Math.max(span, Math.hypot(a.model.x - b.model.x, a.model.z - b.model.z));
    if (span < MIN_SPREAD * footprintM) {
      warnings.push(`The points are only ${span.toFixed(1)} m apart on a building about ${footprintM.toFixed(0)} m across, so the fit can drift away from them. Pick points near opposite ends.`);
    }
  }
  return { residuals: off, maxM, warnings };
}
