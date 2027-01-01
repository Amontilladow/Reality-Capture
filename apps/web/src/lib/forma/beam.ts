/** Continuous beam on simple supports under a varying load, by the direct stiffness method. Units kN and m. */
export interface BeamResult {
  /** Reaction at each support, in the order given (kN, positive against the load). */
  reactions: number[];
  M: number;
  Q: number;
  /** Largest deflection (mm). */
  d: number;
}

export function continuousBeam(length: number, supports: number[], load: (x: number) => number, EI: number): BeamResult {
  const points = [...new Set([0, length, ...supports, ...Array.from({ length: 201 }, (_, i) => (length * i) / 200)].map((x) => Math.round(x * 1e6) / 1e6))].sort((a, b) => a - b);
  // Merge slivers so the matrix stays well conditioned.
  const x = points.filter((p, i) => i === 0 || p - points[i - 1] > 1e-4 || supports.some((s) => Math.abs(s - p) < 1e-6));
  const n = x.length * 2;
  const K = Array.from({ length: n }, () => new Float64Array(n));
  const F = new Float64Array(n);
  const elements: { k: number[][]; f: number[]; dof: number[] }[] = [];
  for (let e = 0; e < x.length - 1; e++) {
    const L = x[e + 1] - x[e];
    const c = EI / L ** 3;
    const k = [
      [12, 6 * L, -12, 6 * L],
      [6 * L, 4 * L * L, -6 * L, 2 * L * L],
      [-12, -6 * L, 12, -6 * L],
      [6 * L, 2 * L * L, -6 * L, 4 * L * L],
    ].map((row) => row.map((v) => v * c));
    // Consistent nodal loads of a linearly varying load.
    const a = load(x[e] + 1e-9), b = load(x[e + 1] - 1e-9);
    const f = [(L * (7 * a + 3 * b)) / 20, (L * L * (3 * a + 2 * b)) / 60, (L * (3 * a + 7 * b)) / 20, -(L * L * (2 * a + 3 * b)) / 60];
    const dof = [2 * e, 2 * e + 1, 2 * e + 2, 2 * e + 3];
    elements.push({ k, f, dof });
    dof.forEach((i, r) => {
      F[i] += f[r];
      dof.forEach((j, s) => (K[i][j] += k[r][s]));
    });
  }
  const fixed = new Set(supports.map((s) => 2 * x.findIndex((p) => Math.abs(p - s) < 1e-4)));
  const free = Array.from({ length: n }, (_, i) => i).filter((i) => !fixed.has(i));
  // Banded Gaussian elimination: each row couples only with its neighbours (bandwidth 4).
  const A = free.map((i) => free.map((j) => K[i][j]));
  const rhs = free.map((i) => F[i]);
  const m = free.length;
  for (let p = 0; p < m; p++) {
    for (let r = p + 1; r < Math.min(m, p + 5); r++) {
      const factor = A[r][p] / A[p][p];
      if (!factor) continue;
      for (let c = p; c < Math.min(m, p + 5); c++) A[r][c] -= factor * A[p][c];
      rhs[r] -= factor * rhs[p];
    }
  }
  const u = new Float64Array(n);
  for (let r = m - 1; r >= 0; r--) {
    let s = rhs[r];
    for (let c = r + 1; c < Math.min(m, r + 5); c++) s -= A[r][c] * u[free[c]];
    u[free[r]] = s / A[r][r];
  }
  const reactions = supports.map((s) => {
    const i = 2 * x.findIndex((p) => Math.abs(p - s) < 1e-4);
    return F[i] - K[i].reduce((sum, v, j) => sum + v * u[j], 0);
  });
  let M = 0, Q = 0;
  for (const el of elements) {
    const end = el.k.map((row, r) => row.reduce((sum, v, s) => sum + v * u[el.dof[s]], 0) - el.f[r]);
    M = Math.max(M, Math.abs(end[1]), Math.abs(end[3]));
    Q = Math.max(Q, Math.abs(end[0]), Math.abs(end[2]));
  }
  let d = 0;
  for (let i = 0; i < n; i += 2) d = Math.max(d, Math.abs(u[i]) * 1000);
  return { reactions, M, Q, d };
}
