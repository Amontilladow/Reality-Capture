import { describe, expect, it } from 'vitest';
import { fitPlanToModel, planToModel, type CameraLocation } from '@engineeringos/types';
import { disciplineOf, modelHeading, nearestStation, panoLon, stationInModel, type PlanLink, directionTo } from './reality';

// A 30 m x 20 m plan (aspect 2/3), rotated 90 degrees into the model and shifted.
const points = [
  { planX: 0, planY: 0, model: { x: 100, y: 3, z: 50 } },
  { planX: 1, planY: 0, model: { x: 100, y: 3, z: 80 } },
  { planX: 0, planY: 1, model: { x: 80, y: 3, z: 50 } },
];
const fit = fitPlanToModel(points, 2 / 3);
const reg: PlanLink = { ...fit, drawingId: 'd', pageNumber: 1, cameraHeightM: 1.6, points };
const loc: CameraLocation = { id: 'l', name: 'A', buildingId: null, buildingName: null, levelId: null, levelName: null, drawingId: 'd', drawingTitle: 'Plan', pageNumber: 1, posXNorm: 0.5, posYNorm: 0.5, elementId: null, captureCount: 1 };

describe('plan registration', () => {
  it('recovers scale, rotation and translation from matching points', () => {
    expect(fit.rmsErrorM).toBeLessThan(1e-6);
    expect(planToModel(fit, 1, 1)).toEqual({ x: expect.closeTo(80, 6), z: expect.closeTo(80, 6) });
    expect(fit.floorY).toBe(3);
  });
  it('reports the error when the points disagree', () => {
    expect(fitPlanToModel([...points, { planX: 1, planY: 1, model: { x: 81, y: 3, z: 80 } }], 2 / 3).rmsErrorM).toBeGreaterThan(0.2);
  });
  it('refuses points that cannot define a transform', () => {
    expect(() => fitPlanToModel(points.slice(0, 1), 1)).toThrow();
    expect(() => fitPlanToModel([points[0], points[0]], 1)).toThrow();
  });
  it('places a camera only when its plan page is registered', () => {
    expect(stationInModel(loc, [reg])).toEqual({ x: expect.closeTo(90, 6), y: 4.6, z: expect.closeTo(65, 6) });
    expect(stationInModel({ ...loc, pageNumber: 2 }, [reg])).toBeUndefined();
    expect(stationInModel({ ...loc, drawingId: 'other' }, [reg])).toBeUndefined();
    expect(stationInModel({ ...loc, posXNorm: null }, [reg])).toBeUndefined();
  });
  it('converts headings both ways across the 180 degree seam', () => {
    expect(modelHeading(170, 30)).toBeCloseTo(-160);
    expect(panoLon(-160, 30)).toBeCloseTo(170);
  });
  it('suggests only a camera on the same floor and within range', () => {
    const stations = [{ id: 'near', position: { x: 2, y: 1.6, z: 0 } }, { id: 'upstairs', position: { x: 0, y: 8, z: 0 } }, { id: 'far', position: { x: 40, y: 1.6, z: 0 } }];
    expect(nearestStation({ x: 0, y: 1, z: 0 }, stations)?.id).toBe('near');
    expect(nearestStation({ x: 0, y: 20, z: 0 }, stations)).toBeUndefined();
  });
  it('groups IFC types into disciplines', () => {
    expect(['IFCWALLSTANDARDCASE', 'IfcBeam', 'IfcDuctSegment', 'IfcBuildingElementProxy'].map(disciplineOf)).toEqual(['Architecture', 'Structure', 'MEP', 'Other']);
  });
});

it('directionTo looks from a camera towards a point, in degrees', () => {
  const d = directionTo({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 1 });
  expect(d.heading).toBeCloseTo(90);
  expect(d.pitch).toBeCloseTo(45);
});
