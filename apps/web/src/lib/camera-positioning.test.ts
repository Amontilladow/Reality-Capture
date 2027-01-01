import { describe, it, expect } from 'vitest';
import { fitSurveyToModel, headingFromPlan, surveyToModel, type CameraLocation } from '@engineeringos/types';
import { compareOffset, locateStation, yawOffsetFromPlan, type PlanLink } from './reality';

// A plan drawn 10 m wide, square to the model: plan right is +x, plan down is +z.
const reg: PlanLink = { a: 10, b: 0, tx: 0, tz: 0, pageAspect: 1, drawingId: 'd', pageNumber: 1, floorY: 3, cameraHeightM: 1.6, rmsErrorM: 0, points: [] };
const loc = (patch: Partial<CameraLocation> = {}) => ({ id: 'l', drawingId: 'd', pageNumber: 1, posXNorm: 0.5, posYNorm: 0.2, ...patch }) as CameraLocation;

// UTM-sized coordinates; east is model +x, north is model -z.
const control = [
  { easting: 235000, northing: 2700000, elevation: 12, model: { x: 0, y: 0, z: 0 } },
  { easting: 235020, northing: 2700000, elevation: 12, model: { x: 20, y: 0, z: 0 } },
  { easting: 235000, northing: 2700010, elevation: 12, model: { x: 0, y: 0, z: -10 } },
];

describe('survey control', () => {
  it('places survey coordinates in the model without mirroring', () => {
    const fit = fitSurveyToModel(control);
    expect(fit.rmsErrorM).toBeLessThan(1e-3);
    expect(fit.dy).toBeCloseTo(-12);
    const at = surveyToModel(fit, 235005, 2700004);
    expect(at.x).toBeCloseTo(5, 3);
    expect(at.z).toBeCloseTo(-4, 3);
  });

  it('refuses points whose distances do not agree, such as millimetres against metres', () => {
    expect(() => fitSurveyToModel(control.map((p) => ({ ...p, model: { x: p.model.x * 1000, y: 0, z: p.model.z * 1000 } })))).toThrow(/metres/);
  });
});

describe('locateStation', () => {
  const survey = fitSurveyToModel(control);

  it('uses the plan pin when nothing better exists, with the point height over the plan height', () => {
    expect(locateStation(loc(), [reg])).toEqual({ position: { x: 5, y: 4.6, z: 2 }, source: 'plan' });
    expect(locateStation(loc({ cameraHeightM: 2 }), [reg])!.position.y).toBe(5);
  });

  it('prefers a point placed in this model, but not one placed in another', () => {
    const placed = loc({ modelId: 'root', modelX: 1, modelY: 6, modelZ: 2 });
    expect(locateStation(placed, [reg], { rootModelId: 'root' })).toEqual({ position: { x: 1, y: 7.6, z: 2 }, source: 'model' });
    expect(locateStation(placed, [reg], { rootModelId: 'other' })!.source).toBe('plan');
    expect(locateStation(loc({ drawingId: null, modelId: 'x', modelX: 1, modelY: 1, modelZ: 1 }), [], { rootModelId: 'root' })).toBeUndefined();
  });

  it('prefers survey coordinates when the model has survey control', () => {
    const surveyed = loc({ surveyE: 235005, surveyN: 2700004, surveyZ: 15 });
    const at = locateStation(surveyed, [reg], { rootModelId: 'root', survey })!;
    expect(at.source).toBe('survey');
    expect(at.position.x).toBeCloseTo(5, 3);
    expect(at.position.y).toBeCloseTo(4.6);
    expect(locateStation(surveyed, [reg])!.source).toBe('plan');
  });
});

describe('viewing direction', () => {
  it('turns a plan heading into the model, following the plan rotation', () => {
    // Plan top is model -z (-90°), plan right is model +x (0°).
    expect(headingFromPlan(reg, 0)).toBeCloseTo(-90);
    expect(headingFromPlan(reg, 90)).toBeCloseTo(0);
    expect(headingFromPlan({ ...reg, a: 0, b: 10 }, 0)).toBeCloseTo(0);
  });

  it('puts the centre of the photo, longitude 180, on the heading', () => {
    const offset = yawOffsetFromPlan(reg, 90)!;
    expect((180 + offset) % 360).toBeCloseTo(0);
    expect(yawOffsetFromPlan(reg, null)).toBeUndefined();
    expect(yawOffsetFromPlan(undefined, 90)).toBeUndefined();
  });

  it('keeps two dates facing the same way when both directions are of one kind', () => {
    expect(compareOffset({ planHeadingDeg: 90 }, { planHeadingDeg: 30 })).toEqual({ degrees: 60, known: true });
    expect(compareOffset({ planHeadingDeg: 90 }, { compassHeadingDeg: 30 })).toEqual({ degrees: 0, known: false });
  });
});
