import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { fitPlanToModel, type RegistrationPoint } from '@engineeringos/types';
import { assessRegistration, residuals, snapToCorner } from './registrationAids';

// Test Villa: 16 x 12 m footprint on an A3 page, exact corners from the plan PDF.
const L = 0.13095, R = 0.81667, T = 0.08754, B = 0.81481, aspect = 841.89 / 1190.55;
const at = (planX: number, planY: number, x: number, z: number): RegistrationPoint => ({ planX, planY, model: { x, y: -1, z } });
const exact = [at(L, B, 0, 0), at(L, T, 0, -12), at(R, B, 16, 0)];
const assess = (points: RegistrationPoint[], footprint = 20) => assessRegistration(fitPlanToModel(points, aspect), points, footprint);
// Zoomed in: 100 px per metre, so the 0.2 m wall corners are 20 px apart.
const toScreen = (p: THREE.Vector3) => ({ x: p.x * 100, y: p.z * 100 });
const edges = new Float32Array([0, -3, 0, 0, 0, 0, 0.2, -3, -0.2, 0.2, 0, -0.2]);
const zoom = (pixelsPerMetre: number) => (p: THREE.Vector3) => ({ x: p.x * pixelsPerMetre, y: p.z * pixelsPerMetre });

describe('snapping a picked point to a model corner', () => {
  it('takes the corner nearest the cursor, at the clicked height', () => {
    expect(snapToCorner(edges, { x: 0.05, y: -1.4, z: -0.04 }, { x: 3, y: -3 }, toScreen)).toEqual({ x: 0, y: -1.4, z: 0 });
  });

  it('does not guess between two nearby corners it cannot tell apart at this zoom', () => {
    expect(snapToCorner(edges, { x: 0.05, y: -1, z: -0.04 }, { x: 1, y: -1 }, zoom(30))).toBe('crowded');
  });

  // 1 m apart in the world but 5 px on screen when zoomed far out: no world-space window may drop the rival.
  it('judges closeness on screen at every zoom', () => {
    const two = [0, 0, 0, 1, 0, 0];
    expect(snapToCorner(two, { x: 0, y: 0, z: 0 }, { x: 0, y: 0 }, zoom(5))).toBe('crowded');
    expect(snapToCorner(two, { x: 0, y: 0, z: 0 }, { x: 0, y: 0 }, zoom(100))).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('leaves the point alone when no corner is within reach', () => {
    expect(snapToCorner(edges, { x: 0.6, y: -1, z: -0.6 }, { x: 60, y: -60 }, toScreen)).toBeNull();
  });
});

describe('registration quality', () => {
  it('places exact points the same every time and finds nothing to question', () => {
    const fit = fitPlanToModel(exact, aspect);
    expect(fit).toEqual(fitPlanToModel(exact, aspect));
    expect(Math.max(...residuals(fit, exact))).toBeLessThan(0.001);
    expect(assess(exact).warnings).toEqual([]);
  });

  it('flags a low RMS with one residual above tolerance', () => {
    const points = [...exact, at(R, T, 16, -12), at((L + R) / 2, B, 8, 0), at((L + R) / 2, T, 8, -12), at(L, (T + B) / 2, 0.08, -6)];
    const fit = fitPlanToModel(points, aspect);
    const result = assessRegistration(fit, points, 20);
    expect(fit.rmsErrorM).toBeLessThan(0.05);
    expect(result.maxM).toBeGreaterThan(0.05);
    expect(result.warnings.join(' ')).toMatch(/Poor alignment.*point 7/);
  });

  // The review's case: every residual stays under tolerance, so only the leave-one-out check sees it.
  it('flags one bad point among three even when the residuals look small', () => {
    const points = [exact[0], exact[1], at(R, B, 15.88, 0)];
    const result = assess(points);
    expect(result.maxM).toBeLessThan(0.05);
    expect(result.warnings.join(' ')).toMatch(/The points disagree: without point \d/);
  });

  it('always questions two points', () => {
    expect(assess([exact[0], exact[2]]).warnings.join(' ')).toMatch(/Only two points/);
  });

  it('does not call well spread points on a small drawing bunched', () => {
    // A drawing 14% of the sheet wide, placed to scale.
    const small = [at(0.1, 0.8, 0, 0), at(0.1, 0.8 - 0.105 / aspect, 0, -12), at(0.24, 0.8, 16, 0)];
    expect(assessRegistration(fitPlanToModel(small, aspect), small, 20).warnings).toEqual([]);
  });

  it('spots points bunched on one part of a building, however large they are drawn', () => {
    const near = [at(0.1, 0.9, 0, 0), at(0.9, 0.9, 4, 0), at(0.1, 0.1, 0, -5.65685)];
    expect(assessRegistration(fitPlanToModel(near, 1), near, 60).warnings.join(' ')).toMatch(/only .* m apart/);
  });

  it('does not let a repeated pick stand in for a third point', () => {
    const repeated = [at(L, B, 0, 0), at(R, B, 16.5, 0.4), at(L, B, 0, 0)];
    expect(assess(repeated).warnings.join(' ')).toMatch(/fewer than three different places/);
    const twice = [exact[0], exact[2], at(L + 0.0005, B, 0.0117, 0)];
    expect(assess(twice).warnings.join(' ')).toMatch(/fewer than three different places/);
  });
});
