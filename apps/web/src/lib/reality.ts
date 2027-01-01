import { headingFromPlan, planToModel, surveyToModel, wrapDegrees, type CameraLocation, type PlanTransform, type SurveyTransform } from '@engineeringos/types';

/** The module's heading, shown above the title on every Reality Capture page. */
export const REALITY_EYEBROW = 'M4OS | REALITY CAPTURE';

export interface PlanLink extends PlanTransform { drawingId: string; pageNumber: number; floorY: number; cameraHeightM: number; rmsErrorM: number; points: unknown[] }
export interface Vec3 { x: number; y: number; z: number }

/** The registration that covers a camera location: same plan and same page. */
export function registrationFor<T extends PlanLink>(loc: CameraLocation | undefined, regs: T[]): T | undefined {
  if (!loc?.drawingId || loc.posXNorm === null || loc.posYNorm === null) return undefined;
  return regs.find((r) => r.drawingId === loc.drawingId && r.pageNumber === (loc.pageNumber ?? 1));
}

export type PositionSource = 'survey' | 'model' | 'plan';
export interface ModelContext { rootModelId?: string; survey?: SurveyTransform | null }

export const SOURCE_LABEL: Record<PositionSource, string> = {
  survey: 'survey coordinates', model: 'placed in the model', plan: 'floor plan pin',
};

/**
 * Where a camera location stands in the model, and from which data: survey coordinates first, then a point
 * placed in this model, then the pin on a registered floor plan. Nothing comes from GPS or image metadata.
 */
export function locateStation(loc: CameraLocation, regs: PlanLink[], ctx: ModelContext = {}): { position: Vec3; source: PositionSource } | undefined {
  const reg = registrationFor(loc, regs);
  const height = loc.cameraHeightM ?? reg?.cameraHeightM ?? 1.6;
  const placed = Boolean(ctx.rootModelId) && loc.modelId === ctx.rootModelId
    && loc.modelX != null && loc.modelY != null && loc.modelZ != null;
  if (ctx.survey && loc.surveyE != null && loc.surveyN != null) {
    const floorY = loc.surveyZ != null && ctx.survey.dy != null ? loc.surveyZ + ctx.survey.dy : placed ? loc.modelY! : reg?.floorY;
    if (floorY !== undefined) {
      const { x, z } = surveyToModel(ctx.survey, loc.surveyE, loc.surveyN);
      return { position: { x, y: floorY + height, z }, source: 'survey' };
    }
  }
  if (placed) return { position: { x: loc.modelX!, y: loc.modelY! + height, z: loc.modelZ! }, source: 'model' };
  if (!reg) return undefined;
  const { x, z } = planToModel(reg, loc.posXNorm!, loc.posYNorm!);
  return { position: { x, y: reg.floorY + height, z }, source: 'plan' };
}

export function stationInModel(loc: CameraLocation, regs: PlanLink[], ctx?: ModelContext): Vec3 | undefined {
  return locateStation(loc, regs, ctx)?.position;
}

/** A panorama's centre is at longitude 180 in ThreeJsViewer (the two edges of the image are at 0). */
export const PANORAMA_CENTRE_LON = 180;

/** The yaw offset that follows from a direction set on a registered plan. */
export function yawOffsetFromPlan(reg: PlanTransform | undefined, planHeadingDeg: number | null | undefined): number | undefined {
  if (!reg || planHeadingDeg === null || planHeadingDeg === undefined) return undefined;
  return wrapDegrees(headingFromPlan(reg, planHeadingDeg) - PANORAMA_CENTRE_LON);
}

/**
 * Degrees to add to the longitude of panorama `a` so panorama `b` faces the same way. Zero when the two have
 * no direction of the same kind, so they then turn together from wherever each starts.
 */
export function compareOffset(
  a: { planHeadingDeg?: number | null; compassHeadingDeg?: number | null },
  b: { planHeadingDeg?: number | null; compassHeadingDeg?: number | null },
): { degrees: number; known: boolean } {
  if (a.planHeadingDeg != null && b.planHeadingDeg != null) return { degrees: wrapDegrees(a.planHeadingDeg - b.planHeadingDeg), known: true };
  if (a.compassHeadingDeg != null && b.compassHeadingDeg != null) return { degrees: wrapDegrees(Number(a.compassHeadingDeg) - Number(b.compassHeadingDeg)), known: true };
  return { degrees: 0, known: false };
}

/**
 * The registered camera nearest to a model point on the same floor. It is a proximity suggestion only:
 * nothing here knows about walls, so it never claims the camera can see the point.
 */
export function nearestStation(point: Vec3, stations: Array<{ id: string; position: Vec3 }>, maxDistanceM = 15) {
  let best: { id: string; distanceM: number } | undefined;
  for (const s of stations) {
    const height = s.position.y - point.y;
    if (height < -2.5 || height > 4) continue;
    const distanceM = Math.hypot(s.position.x - point.x, s.position.z - point.z);
    if (distanceM <= maxDistanceM && (!best || distanceM < best.distanceM)) best = { id: s.id, distanceM };
  }
  return best;
}

/** Panorama longitude to model heading (degrees, atan2(z, x)) and back. */
export const modelHeading = (lon: number, yawOffset: number) => wrapDegrees(lon + yawOffset);
export const panoLon = (heading: number, yawOffset: number) => wrapDegrees(heading - yawOffset);

/** Compass heading and tilt, in degrees, that look from a camera towards a model point. */
export function directionTo(from: Vec3, to: Vec3): { heading: number; pitch: number } {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  return { heading: (Math.atan2(dz, dx) * 180) / Math.PI, pitch: (Math.atan2(to.y - from.y, Math.hypot(dx, dz)) * 180) / Math.PI };
}

export type DisciplineGroup = 'Architecture' | 'Structure' | 'MEP' | 'Other';
export function disciplineOf(ifcType: string): DisciplineGroup {
  const t = ifcType.toUpperCase();
  if (/PIPE|DUCT|CABLE|FLOW|DISTRIBUTION|ENERGYCONVERSION|SANITARY|LIGHT|OUTLET|VALVE|PUMP|AIRTERMINAL|FIRESUPPRESSION/.test(t)) return 'MEP';
  if (/BEAM|COLUMN|FOOTING|PILE|REINFORC|TENDON|MEMBER|PLATE/.test(t)) return 'Structure';
  if (/WALL|DOOR|WINDOW|SLAB|ROOF|STAIR|RAILING|COVERING|FURNI|CURTAIN|RAMP|SPACE/.test(t)) return 'Architecture';
  return 'Other';
}
