// Spatial registration between a floor-plan page and a BIM model.
//
// The user marks the same places on the plan and in the model. A similarity transform (one scale, one rotation,
// one shift; never a stretch or a mirror) is fitted to those pairs by least squares. The leftover distance is
// reported, so the viewer never implies more accuracy than the points support.

export interface RegistrationPoint {
  /** Plan position as fractions of the page (0..1), the same units as a camera pin. */
  planX: number;
  planY: number;
  /** The matching point in the model, metres, viewer axes (Y up). */
  model: { x: number; y: number; z: number };
}

export interface PlanTransform {
  a: number;
  b: number;
  tx: number;
  tz: number;
  /** Page height divided by page width, so both plan axes use the same unit. */
  pageAspect: number;
}

export interface PlanFit extends PlanTransform {
  floorY: number;
  rmsErrorM: number;
}

export function fitPlanToModel(points: RegistrationPoint[], pageAspect: number): PlanFit {
  if (points.length < 2) throw new Error('Mark at least two matching points.');
  if (!(pageAspect > 0)) throw new Error('The plan page size is unknown.');
  const n = points.length;
  const src = points.map((p) => ({ u: p.planX, v: p.planY * pageAspect }));
  const mean = (values: number[]) => values.reduce((s, v) => s + v, 0) / n;
  const um = mean(src.map((s) => s.u));
  const vm = mean(src.map((s) => s.v));
  const xm = mean(points.map((p) => p.model.x));
  const zm = mean(points.map((p) => p.model.z));

  let numA = 0;
  let numB = 0;
  let den = 0;
  points.forEach((p, i) => {
    const du = src[i].u - um;
    const dv = src[i].v - vm;
    const dx = p.model.x - xm;
    const dz = p.model.z - zm;
    numA += du * dx + dv * dz;
    numB += du * dz - dv * dx;
    den += du * du + dv * dv;
  });
  if (den < 1e-6) throw new Error('The plan points are too close together. Pick points far apart.');
  const a = numA / den;
  const b = numB / den;
  if (Math.hypot(a, b) < 1e-6) throw new Error('The model points are too close together. Pick points far apart.');

  const t: PlanTransform = { a, b, tx: xm - (a * um - b * vm), tz: zm - (b * um + a * vm), pageAspect };
  const rmsErrorM = Math.sqrt(
    mean(
      points.map((p) => {
        const q = planToModel(t, p.planX, p.planY);
        return (q.x - p.model.x) ** 2 + (q.z - p.model.z) ** 2;
      }),
    ),
  );
  return { ...t, floorY: mean(points.map((p) => p.model.y)), rmsErrorM };
}

export function planToModel(t: PlanTransform, planX: number, planY: number): { x: number; z: number } {
  const u = planX;
  const v = planY * t.pageAspect;
  return { x: t.a * u - t.b * v + t.tx, z: t.b * u + t.a * v + t.tz };
}

/** Degrees in (-180, 180]. Model heading = atan2(z, x); a panorama's longitude turns the same way. */
export function wrapDegrees(deg: number): number {
  const d = ((deg % 360) + 360) % 360;
  return d > 180 ? d - 360 : d;
}
