import type { Member, Project, PropSystem } from './types';
import type { Profile } from './profiles';

export interface SpanResult {
  span: number;
  w: number;
  M: number;
  Q: number;
  d: number;
  dLimit: number;
  ratios: { bending: number; shear: number; deflection: number };
  ratio: number;
}

type Section = { M: number; Q: number; EI: number };

/**
 * UDL w (kN/m) on span L. Continuous interior: wL2/10, 0.6wL, wL4/145EI. Two-span piece: wL2/8, 0.625wL, wL4/145EI.
 * Simple: wL2/8, 0.5wL, 5wL4/384EI.
 */
export function spanCheck(w: number, L: number, s: Section, kind: 'interior' | 'two-span' | 'simple', defl: number, maxMm: number): SpanResult {
  const M = (w * L * L) / (kind === 'interior' ? 10 : 8);
  const Q = w * L * (kind === 'simple' ? 0.5 : kind === 'two-span' ? 0.625 : 0.6);
  const d = (kind === 'simple' ? (5 * w * L ** 4) / (384 * s.EI) : (w * L ** 4) / (145 * s.EI)) * 1000;
  const dLimit = Math.min((L * 1000) / defl, maxMm);
  const ratios = { bending: M / s.M, shear: Q / s.Q, deflection: d / dLimit };
  return { span: L, w, M, Q, d, dLimit, ratios, ratio: Math.max(ratios.bending, ratios.shear, ratios.deflection) };
}

export function loads(p: Project, profile: Profile, thickness: number) {
  const self = p.gammaConcrete * thickness;
  const a = profile.inSitu;
  const service = profile.constructionLoad + (a ? Math.min(Math.max(a.fraction * self, a.min), a.max) : 0);
  const total = Math.max(self + profile.formworkSelf + service, profile.minTotal ?? 0);
  return { self, formwork: profile.formworkSelf, service, total };
}

/** Section values after the hot-climate reduction. */
export function derate<T extends Section>(m: T, hot: boolean, profile: Profile): T {
  return hot ? { ...m, M: m.M * profile.hot.strength, Q: m.Q * profile.hot.strength, EI: m.EI * profile.hot.stiffness } : m;
}

/** Timber is reduced for heat; aluminium is not. */
export function member(m: Member, p: Project, profile: Profile): Member {
  return m.id.startsWith('ALU') ? m : derate(m, p.hotClimate, profile);
}

/** Permissible axial load (kN) of a pin-ended tube (Perry-Robertson, global factor 1.65): an upper bound on any chart. */
export function tubePermissible(L: number, t: PropSystem['tube']): number {
  const E = 205000, di = t.od - 2 * t.t;
  const A = (Math.PI / 4) * (t.od ** 2 - di ** 2);
  const r = Math.sqrt(t.od ** 2 + di ** 2) / 4;
  const lam = (L * 1000) / r;
  const pE = (Math.PI ** 2 * E) / lam ** 2;
  const eta = 0.0055 * Math.max(lam - 0.2 * Math.sqrt((Math.PI ** 2 * E) / t.fy), 0);
  const phi = (t.fy + (eta + 1) * pE) / 2;
  return ((pE * t.fy) / (phi + Math.sqrt(phi ** 2 - pE * t.fy))) * A / 1.65 / 1000;
}

/** Allowable load on one standard: lowest of the supplier curve, jack SWL and tube bound. Zero beyond the curve. */
export function standardCapacity(le: number, s: PropSystem): number {
  const c = [...s.curve].sort((a, b) => a.L - b.L);
  if (le > c[c.length - 1].L + 1e-9) return 0;
  let chart = c[0].P;
  for (let i = 1; i < c.length; i++) {
    if (le >= c[i - 1].L) chart = c[i - 1].P + ((c[i].P - c[i - 1].P) * (Math.min(le, c[i].L) - c[i - 1].L)) / (c[i].L - c[i - 1].L);
  }
  return Math.min(chart, s.jackSwl, tubePermissible(le, s.tube));
}

/** Fewest standard pieces whose length leaves the two jacks within their combined range. */
export function stack(height: number, s: PropSystem): { pieces: number[]; jackEach: number } | null {
  const min = height - 2 * s.jackMax, max = height - 2 * s.jackMin;
  let best: number[] | null = null;
  const walk = (start: number, sum: number, pieces: number[]) => {
    if (sum >= min - 1e-9 && sum <= max + 1e-9 && (!best || pieces.length < best.length)) best = [...pieces];
    if (sum > max || pieces.length >= 5 || (best && pieces.length >= best.length)) return;
    for (let i = start; i < s.standards.length; i++) walk(i, sum + s.standards[i], [...pieces, s.standards[i]]);
  };
  walk(0, 0, []);
  if (!best) return null;
  const pieces = best as number[];
  return { pieces, jackEach: (height - pieces.reduce((a, b) => a + b, 0)) / 2 };
}
