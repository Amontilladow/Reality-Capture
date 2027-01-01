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

export interface SurveyPoint {
  easting: number;
  northing: number;
  elevation?: number | null;
  /** The same place in the model, metres, viewer axes (Y up). */
  model: { x: number; y: number; z: number };
}

export interface SurveyTransform {
  a: number;
  b: number;
  tx: number;
  tz: number;
  /** Model height minus survey elevation; null when no point gave an elevation. */
  dy: number | null;
}

export interface SurveyFit extends SurveyTransform {
  rmsErrorM: number;
}

/**
 * The plan fit applied to survey control: easting reads like the plan's x, northing like its y turned upside
 * down. Survey coordinates and the model are both in metres, so the fitted scale has to stay near 1.
 */
export function fitSurveyToModel(points: SurveyPoint[]): SurveyFit {
  const fit = fitPlanToModel(points.map((p) => ({ planX: p.easting, planY: -p.northing, model: p.model })), 1);
  const scale = Math.hypot(fit.a, fit.b);
  if (Math.abs(scale - 1) > 0.02) {
    throw new Error(`The survey distances are ${scale.toFixed(3)} times the model distances. Both must be in metres: check the points.`);
  }
  const offsets = points.flatMap((p) => (p.elevation === undefined || p.elevation === null ? [] : [p.model.y - p.elevation]));
  const dy = offsets.length ? offsets.reduce((s, v) => s + v, 0) / offsets.length : null;
  return { a: fit.a, b: fit.b, tx: fit.tx, tz: fit.tz, dy, rmsErrorM: fit.rmsErrorM };
}

export function surveyToModel(t: SurveyTransform, easting: number, northing: number): { x: number; z: number } {
  return planToModel({ ...t, pageAspect: 1 }, easting, -northing);
}

/** Model heading (atan2(z, x)) of the centre of a panorama whose direction was set on a registered plan. */
export function headingFromPlan(t: PlanTransform, planHeadingDeg: number): number {
  return wrapDegrees(planHeadingDeg - 90 + (Math.atan2(t.b, t.a) * 180) / Math.PI);
}
