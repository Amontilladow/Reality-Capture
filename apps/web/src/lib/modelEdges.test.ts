import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { ModelEdges, floorGrid } from './modelEdges';

const box = () => {
  const g = new THREE.BoxGeometry(1, 1, 1);
  return { positions: g.getAttribute('position').array, indices: g.getIndex()!.array, transform: new THREE.Matrix4().makeTranslation(10, 0, 0) };
};
const segments = (e: ModelEdges) => e.object.geometry.getAttribute('position').count / 2;
const source = (ids: number[]) => ({ getItemsIdsWithGeometry: async () => ids, getItemsGeometry: async (batch: number[]) => batch.map(() => [box()]) });

describe('model outlines', () => {
  it('outlines the edges of each element, not the triangle diagonals, and follows hide/show', async () => {
    const edges = new ModelEdges();
    await edges.build(source([1, 2]), () => false);
    expect(segments(edges)).toBe(24);
    edges.object.geometry.computeBoundingBox();
    expect(edges.object.geometry.boundingBox!.min.x).toBeCloseTo(9.5);
    edges.setHidden(new Set([2]));
    expect(segments(edges)).toBe(12);
    edges.setHidden(new Set());
    expect(segments(edges)).toBe(24);
  });

  it('puts the orientation grid just under the model', () => {
    const grid = floorGrid(new THREE.Box3(new THREE.Vector3(0, -3.2, -12), new THREE.Vector3(16, 0, 0)));
    expect(grid.position.x).toBe(8);
    expect(grid.position.y).toBeCloseTo(-3.22);
  });

  it('skips very large models', async () => {
    const edges = new ModelEdges();
    await edges.build(source(Array.from({ length: 5001 }, (_, i) => i)), () => false);
    expect(edges.object.geometry.getAttribute('position')).toBeUndefined();
  });
});
