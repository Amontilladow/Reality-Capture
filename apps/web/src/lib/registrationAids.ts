// Aids for picking registration points accurately, and for saying when the result cannot be trusted.
import * as THREE from 'three';
import { planToModel, type PlanFit, type RegistrationPoint } from '@engineeringos/types';

const SNAP_PIXELS = 10;
const SNAP_METRES = 0.4;
// Two corners closer than this on screen cannot be told apart by a click.
const APART_PIXELS = 14;
export const POOR_FIT_M = 0.05;

/**
 * The corner of the clicked element under the cursor, null when there is none, or 'crowded' when another corner is
 * so close on screen that choosing between them would be a guess. Registration only uses the horizontal position,
 * so each corner is compared at the clicked height: a click anywhere along a vertical edge finds it.
 * `edges` are line-segment vertices (x, y, z); `toScreen` gives canvas pixels.
 */
export function snapToCorner(
  edges: Float32Array,
  hit: { x: number; y: number; z: number },
  cursor: { x: number; y: number },
  toScreen: (p: THREE.Vector3) => { x: number; y: number },
): { x: number; y: number; z: number } | 'crowded' | null {
  let best: { x: number; y: number; z: number; sx: number; sy: number } | null = null;
  let bestPixels = SNAP_PIXELS;
  const corner = new THREE.Vector3();
  const near: { x: number; z: number; sx: number; sy: number }[] = [];
  for (let i = 0; i < edges.length; i += 3) {
    const x = edges[i];
    const z = edges[i + 2];
    if (Math.hypot(x - hit.x, z - hit.z) > SNAP_METRES) continue;
    const s = toScreen(corner.set(x, hit.y, z));
    const pixels = Math.hypot(s.x - cursor.x, s.y - cursor.y);
    near.push({ x, z, sx: s.x, sy: s.y });
    if (pixels <= bestPixels) { bestPixels = pixels; best = { x, y: hit.y, z, sx: s.x, sy: s.y }; }
  }
  if (!best) return null;
  const chosen = best;
  const rival = near.some((c) => Math.hypot(c.x - chosen.x, c.z - chosen.z) > 0.01 && Math.hypot(c.sx - chosen.sx, c.sy - chosen.sy) < APART_PIXELS);
  return rival ? 'crowded' : { x: chosen.x, y: chosen.y, z: chosen.z };
}

/** Distance in metres between where each plan point lands and the model point picked for it. */
export function residuals(fit: PlanFit, points: RegistrationPoint[]): number[] {
  return points.map((p) => {
    const q = planToModel(fit, p.planX, p.planY);
    return Math.hypot(q.x - p.model.x, q.z - p.model.z);
  });
}

/** Reasons not to rely on this registration; empty when the points agree and are well spread. */
export function registrationWarnings(fit: PlanFit, points: RegistrationPoint[]): string[] {
  const warnings: string[] = [];
  const off = residuals(fit, points);
  const worst = off.indexOf(Math.max(...off));
  if (fit.rmsErrorM > POOR_FIT_M) {
    warnings.push(`Poor alignment: fit error ${fit.rmsErrorM.toFixed(2)} m. Check point ${worst + 1} (${off[worst].toFixed(2)} m out).`);
  }
  let spread = 0;
  for (const a of points) for (const b of points) spread = Math.max(spread, Math.hypot(a.planX - b.planX, (a.planY - b.planY) * fit.pageAspect));
  if (spread < 0.25) warnings.push('The points are close together. Pick points near opposite ends of the plan.');
  return warnings;
}
