import type { Pt } from './types';

export function polygonArea(p: Pt[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

export function perimeter(p: Pt[]): number {
  return p.reduce((s, [x, y], i) => s + Math.hypot(p[(i + 1) % p.length][0] - x, p[(i + 1) % p.length][1] - y), 0);
}

export function bounds(p: Pt[]) {
  const xs = p.map((v) => v[0]), ys = p.map((v) => v[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

/** Even-odd rule; points on an edge count as inside. */
export function inside(p: Pt[], x: number, y: number): boolean {
  let odd = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i], [xj, yj] = p[j];
    const cross = (x - xi) * (yj - yi) - (y - yi) * (xj - xi);
    if (Math.abs(cross) < 1e-9 && x >= Math.min(xi, xj) - 1e-9 && x <= Math.max(xi, xj) + 1e-9 && y >= Math.min(yi, yj) - 1e-9 && y <= Math.max(yi, yj) + 1e-9) return true;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) odd = !odd;
  }
  return odd;
}

/** The parts of the line axis = at that lie in the slab and outside every opening, as [from, to] intervals. */
export function clipLine(outline: Pt[], openings: Pt[][], axis: 'x' | 'y', at: number): [number, number][] {
  const k = axis === 'x' ? 0 : 1, o = 1 - k;
  const cuts: number[] = [];
  for (const poly of [outline, ...openings]) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      if (a[k] > at !== b[k] > at) cuts.push(a[o] + ((b[o] - a[o]) * (at - a[k])) / (b[k] - a[k]));
    }
  }
  cuts.sort((u, v) => u - v);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const mid = (cuts[i] + cuts[i + 1]) / 2;
    const x = axis === 'x' ? at : mid, y = axis === 'x' ? mid : at;
    if (inside(outline, x, y) && !openings.some((h) => inside(h, x, y)) && cuts[i + 1] - cuts[i] > 0.05) out.push([cuts[i], cuts[i + 1]]);
  }
  return out;
}
