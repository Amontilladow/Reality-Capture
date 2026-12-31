import { planToModel, wrapDegrees, type CameraLocation, type PlanTransform } from '@engineeringos/types';

/** The module's heading, shown above the title on every Reality Capture page. */
export const REALITY_EYEBROW = 'M4OS | REALITY CAPTURE';

export interface PlanLink extends PlanTransform { drawingId: string; pageNumber: number; floorY: number; cameraHeightM: number; rmsErrorM: number; points: unknown[] }
export interface Vec3 { x: number; y: number; z: number }

/** The registration that covers a camera location: same plan and same page. */
export function registrationFor<T extends PlanLink>(loc: CameraLocation | undefined, regs: T[]): T | undefined {
  if (!loc?.drawingId || loc.posXNorm === null || loc.posYNorm === null) return undefined;
  return regs.find((r) => r.drawingId === loc.drawingId && r.pageNumber === (loc.pageNumber ?? 1));
}

/** Where a camera location stands in the model, or undefined when its plan is not registered. */
export function stationInModel(loc: CameraLocation, regs: PlanLink[]): Vec3 | undefined {
  const reg = registrationFor(loc, regs);
  if (!reg) return undefined;
  const { x, z } = planToModel(reg, loc.posXNorm!, loc.posYNorm!);
  return { x, y: reg.floorY + reg.cameraHeightM, z };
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
