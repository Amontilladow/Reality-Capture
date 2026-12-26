import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { hasCornerAt, screenProjector, snapCandidates } from './snapCandidates';
import { snapToCorner } from './registrationAids';

vi.mock('./modelEdges', () => ({ edgesOf: (meshes: Float32Array[]) => meshes[0] }));

// Top view, 100 px per metre.
const toScreen = (p: THREE.Vector3) => ({ x: p.x * 100, y: p.z * 100 });
const post = (x: number, z: number, y = 0) => new Float32Array([x, y, z, x, y - 3, z]);
function model(elements: Float32Array[]) {
  return {
    getItemsIdsWithGeometry: vi.fn(async () => elements.map((_, i) => i)),
    getBoxes: vi.fn(async (ids: number[]) => ids.map((i) => {
      const box = new THREE.Box3();
      for (let v = 0; v < elements[i].length; v += 3) box.expandByPoint(new THREE.Vector3(elements[i][v], elements[i][v + 1], elements[i][v + 2]));
      return box;
    })),
    getItemsGeometry: vi.fn(async (ids: number[]) => ids.map((i) => [elements[i]])),
  };
}
const hit = { x: 0, y: 0, z: 0 };
const cursor = { x: 1, y: 0 };
const pick = async (m: ReturnType<typeof model>, hidden = new Set<number>(), planes: THREE.Plane[] = []) => {
  const vertices = await snapCandidates(m, hidden, planes, hit.y, cursor, toScreen);
  return vertices && snapToCorner(vertices, hit, cursor, toScreen);
};

describe('corner candidates', () => {
  it('finds competing corners on different elements', async () => {
    expect(await pick(model([post(0, 0), post(0.08, 0)]))).toBe('crowded');
  });

  it('leaves out hidden elements', async () => {
    expect(await pick(model([post(0, 0), post(0.08, 0)]), new Set([1]))).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('leaves out geometry removed by a section cut', async () => {
    const above = post(0.08, 0, 8);
    above[4] = 5; // the whole element is above the cut
    const cut = [new THREE.Plane(new THREE.Vector3(0, -1, 0), 1)]; // keeps y <= 1
    expect(await pick(model([post(0, 0), above]), new Set(), cut)).toEqual({ x: 0, y: 0, z: 0 });
    expect(await pick(model([post(0, 0), above]))).toBe('crowded');
  });

  it('only reads geometry for elements under the cursor, and gives up when there are too many', async () => {
    const m = model([post(0, 0), post(50, 50)]);
    await pick(m);
    expect(m.getItemsGeometry).toHaveBeenCalledWith([0]);
    expect(await pick(model(Array.from({ length: 401 }, () => post(0, 0))))).toBeNull();
    expect(await snapCandidates(model(Array.from({ length: 401 }, () => post(0, 0))), new Set(), [], 0, cursor, toScreen)).toBeNull();
  });
});

describe('the clicked view and the clicked element', () => {
  it('keeps projecting as the camera stood when the click happened', () => {
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
    camera.position.set(0, 10, 0);
    camera.lookAt(0, 0, 0);
    const project = screenProjector(camera, 800, 800);
    const point = new THREE.Vector3(2, 0, 1);
    const before = project(point);
    camera.position.set(3, 4, 5);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    expect(project(point)).toEqual(before);
  });

  it('knows whether a corner belongs to the clicked element or to one behind it', async () => {
    const m = model([post(0, 0), post(0.05, 0, -3)]);
    expect(await hasCornerAt(m, 0, { x: 0, z: 0 })).toBe(true);
    expect(await hasCornerAt(m, 0, { x: 0.05, z: 0 })).toBe(false);
  });
});
