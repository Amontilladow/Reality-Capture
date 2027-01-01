import { bounds, clipLine, inside } from './geometry';
import type { Slab } from './types';

export interface Run {
  /** Direction the piece runs in. */
  dir: 'x' | 'y';
  at: number;
  from: number;
  to: number;
}
export interface Node {
  x: number;
  y: number;
}

/** Distance of the first prop line from a slab edge, and from a beam face. */
export const EDGE_MARGIN: [number, number] = [0.1, 0.4];
export const FACE_MARGIN: [number, number] = [0.25, 0.75];

/**
 * Prop lines across [lo, hi] using only ledger lengths no longer than max, with the two end offsets inside their ranges.
 * Fewest bays first, then the most uniform. Falls back to equal non-standard bays (flagged) when ledgers cannot fit.
 */
export function compose(lo: number, hi: number, ledgers: number[], max: number, a: [number, number], b: [number, number]): { lines: number[]; standard: boolean } {
  const L = hi - lo;
  const cand = ledgers.filter((l) => l <= max + 1e-9).sort((u, v) => v - u);
  let best: { key: number; spans: number[] } | null = null;
  const walk = (start: number, sum: number, spans: number[]) => {
    const slack = L - sum;
    if (slack >= a[0] + b[0] - 1e-9 && slack <= a[1] + b[1] + 1e-9) {
      const key = spans.length * 100 + (spans.length ? Math.max(...spans) - Math.min(...spans) : 0);
      if (!best || key < best.key) best = { key, spans: [...spans] };
    }
    if (slack < a[0] + b[0] || (best && spans.length >= best.spans.length)) return;
    for (let i = start; i < cand.length; i++) walk(i, sum + cand[i], [...spans, cand[i]]);
  };
  if (cand.length && L / cand[0] < 40) {
    // Long bays: lay the longest ledger first, then search the remainder.
    const fixed = Math.max(0, Math.floor(L / cand[0]) - 3);
    walk(0, fixed * cand[0], Array(fixed).fill(cand[0]));
  }
  const found = best as { spans: number[] } | null;
  if (found) {
    const slack = L - found.spans.reduce((s, v) => s + v, 0);
    const d = Math.min(a[1], Math.max(a[0], slack - Math.min(b[1], Math.max(b[0], slack / 2))));
    const lines = [lo + d];
    for (const s of found.spans) lines.push(lines[lines.length - 1] + s);
    return { lines, standard: true };
  }
  const usable = L - a[0] - b[0];
  if (usable <= 0.05) return { lines: [lo + L / 2], standard: false };
  const n = Math.max(1, Math.ceil(usable / max));
  return { lines: Array.from({ length: n + 1 }, (_, i) => lo + a[0] + (usable * i) / n), standard: false };
}

/** Prop lines along one axis: beams running across it split the slab into bays. */
export function lines(slab: Slab, axis: 'x' | 'y', ledgers: number[], max: number): { lines: number[]; standard: boolean } {
  const box = bounds(slab.outline);
  const lo = axis === 'x' ? box.x0 : box.y0, hi = axis === 'x' ? box.x1 : box.y1;
  // Edges of the outline and openings are also bay ends, so prop lines follow steps in the shape.
  const beams = slab.beams.filter((b) => b.axis === axis).sort((p, q) => p.at - q.at);
  const out: number[] = [];
  let standard = true;
  let start = lo, startM = EDGE_MARGIN;
  for (const b of [...beams, null]) {
    const end = b ? b.at - b.width / 2 : hi;
    const endM = b ? FACE_MARGIN : EDGE_MARGIN;
    if (end - start > 0.3) {
      const c = compose(start, end, ledgers, max, startM, endM);
      out.push(...c.lines);
      standard &&= c.standard;
    }
    if (b) {
      start = b.at + b.width / 2;
      startM = FACE_MARGIN;
    }
  }
  return { lines: out, standard };
}

export const inBeam = (slab: Slab, x: number, y: number) =>
  slab.beams.some((b) => Math.abs((b.axis === 'x' ? x : y) - b.at) < b.width / 2 + 1e-6);

export const onSlab = (slab: Slab, x: number, y: number) => inside(slab.outline, x, y) && !slab.openings.some((h) => inside(h, x, y));

export function gridNodes(slab: Slab, xs: number[], ys: number[]): Node[] {
  const out: Node[] = [];
  for (const x of xs) for (const y of ys) if (onSlab(slab, x, y) && !inBeam(slab, x, y)) out.push({ x, y });
  return out;
}

/** Members along a direction at the given positions, cut at the slab edge, openings and beam faces. */
export function runs(slab: Slab, dir: 'x' | 'y', positions: number[]): Run[] {
  const across = dir === 'x' ? 'y' : 'x';
  const cuts = slab.beams.filter((b) => b.axis === dir).map((b) => [b.at - b.width / 2, b.at + b.width / 2]).sort((a, b) => a[0] - b[0]);
  const out: Run[] = [];
  for (const at of positions) {
    if (slab.beams.some((b) => b.axis === across && Math.abs(b.at - at) < b.width / 2)) continue;
    for (const [from, to] of clipLine(slab.outline, slab.openings, across, at)) {
      let start = from;
      for (const [c0, c1] of cuts) {
        if (c1 <= start || c0 >= to) continue;
        if (c0 - start > 0.05) out.push({ dir, at, from: start, to: c0 });
        start = c1;
      }
      if (to - start > 0.05) out.push({ dir, at, from: start, to });
    }
  }
  return out;
}
