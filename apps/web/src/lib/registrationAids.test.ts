import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { fitPlanToModel, type RegistrationPoint } from '@engineeringos/types';
import { registrationWarnings, residuals, snapToCorner } from './registrationAids';

// Test Villa: 16 x 12 m footprint on an A3 page, exact corners from the plan PDF.
const L = 0.13095, R = 0.81667, T = 0.08754, B = 0.81481, aspect = 841.89 / 1190.55;
const at = (planX: number, planY: number, x: number, z: number): RegistrationPoint => ({ planX, planY, model: { x, y: -1, z } });
const exact = [at(L, B, 0, 0), at(L, T, 0, -12), at(R, B, 16, 0)];
// Zoomed in: 100 px per metre, so the 0.2 m wall corners are 20 px apart.
const toScreen = (p: THREE.Vector3) => ({ x: p.x * 100, y: p.z * 100 });
const edges = new Float32Array([0, -3, 0, 0, 0, 0, 0.2, -3, -0.2, 0.2, 0, -0.2]);

describe('snapping a picked point to a model corner', () => {
  it('takes the corner nearest the cursor, at the clicked height', () => {
    expect(snapToCorner(edges, { x: 0.05, y: -1.4, z: -0.04 }, { x: 3, y: -3 }, toScreen)).toEqual({ x: 0, y: -1.4, z: 0 });
  });

  it('does not guess between corners it cannot tell apart at this zoom', () => {
    const far = (p: THREE.Vector3) => ({ x: p.x * 30, y: p.z * 30 }); // 0.2 m is 6 px
    expect(snapToCorner(edges, { x: 0.05, y: -1, z: -0.04 }, { x: 1, y: -1 }, far)).toBe('crowded');
  });

  it('leaves the point alone when no corner is within reach', () => {
    expect(snapToCorner(edges, { x: 0.6, y: -1, z: -0.6 }, { x: 60, y: -60 }, toScreen)).toBeNull();
  });

  it('never jumps to a corner far from the surface that was hit', () => {
    expect(snapToCorner(edges, { x: 3, y: -1, z: 0 }, { x: 0, y: 0 }, toScreen)).toBeNull();
  });
});

describe('registration quality', () => {
  it('places the manifest cameras exactly from exact points, the same every time', () => {
    const fit = fitPlanToModel(exact, aspect);
    expect(fit).toEqual(fitPlanToModel(exact, aspect));
    expect(Math.max(...residuals(fit, exact))).toBeLessThan(0.001);
    expect(registrationWarnings(fit, exact)).toEqual([]);
  });

  it('names the point that does not agree with the others', () => {
    const wrong = [exact[0], exact[1], at(R, B, 15.6, 0)];
    expect(registrationWarnings(fitPlanToModel(wrong, aspect), wrong)[0]).toMatch(/Poor alignment.*Check point/);
  });

  it('warns about points bunched together', () => {
    const near = [at(L, B, 0, 0), at(L + 0.05, B, 1.17, 0)];
    expect(registrationWarnings(fitPlanToModel(near, aspect), near).join(' ')).toMatch(/close together/);
  });
});
