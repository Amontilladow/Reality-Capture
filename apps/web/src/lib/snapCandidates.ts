// Vertices of every visible element near the cursor, for corner snapping.
import * as THREE from 'three';
import { edgesOf } from './modelEdges';
import { APART_PIXELS, SNAP_PIXELS } from './registrationAids';

interface SnapModel {
  getItemsIdsWithGeometry(): Promise<number[]>;
  getBoxes(localIds: number[]): Promise<THREE.Box3[]>;
  getItemsGeometry(localIds: number[]): Promise<unknown[]>;
}

/** More elements than this under the cursor cannot be compared quickly; the user has to zoom in. */
const MAX_NEAR = 400;
const cache = new WeakMap<object, { ids: number[]; boxes: THREE.Box3[]; edges: Map<number, Float32Array> }>();

/**
 * Null when too many elements are under the cursor to compare. Hidden elements and anything removed by a section
 * cut are left out. Elements are pre-selected by where their footprint falls on screen, never by a distance in metres.
 */
export async function snapCandidates(
  model: SnapModel,
  hidden: ReadonlySet<number>,
  clippingPlanes: THREE.Plane[],
  hitY: number,
  cursor: { x: number; y: number },
  toScreen: (p: THREE.Vector3) => { x: number; y: number },
): Promise<number[] | null> {
  let known = cache.get(model);
  if (!known) {
    const ids = await model.getItemsIdsWithGeometry();
    known = { ids, boxes: await model.getBoxes(ids), edges: new Map() };
    cache.set(model, known);
  }
  const reach = SNAP_PIXELS + APART_PIXELS;
  const corner = new THREE.Vector3();
  const near = known.ids.filter((id, i) => {
    const box = known.boxes[i];
    if (hidden.has(id) || !box || box.isEmpty()) return false;
    const screen = [[box.min.x, box.min.z], [box.min.x, box.max.z], [box.max.x, box.min.z], [box.max.x, box.max.z]]
      .map(([x, z]) => toScreen(corner.set(x, hitY, z)));
    const xs = screen.map((s) => s.x);
    const ys = screen.map((s) => s.y);
    return cursor.x >= Math.min(...xs) - reach && cursor.x <= Math.max(...xs) + reach
      && cursor.y >= Math.min(...ys) - reach && cursor.y <= Math.max(...ys) + reach;
  });
  if (near.length > MAX_NEAR) return null;

  const missing = near.filter((id) => !known.edges.has(id));
  if (missing.length) {
    const geometry = await model.getItemsGeometry(missing);
    missing.forEach((id, i) => known.edges.set(id, edgesOf((geometry[i] ?? []) as Parameters<typeof edgesOf>[0])));
  }
  const vertices: number[] = [];
  for (const id of near) {
    const edges = known.edges.get(id)!;
    for (let i = 0; i < edges.length; i += 3) {
      corner.set(edges[i], edges[i + 1], edges[i + 2]);
      if (clippingPlanes.every((plane) => plane.distanceToPoint(corner) >= -1e-3)) vertices.push(corner.x, corner.y, corner.z);
    }
  }
  return vertices;
}

/** Projects world points onto the canvas as the camera stood when this was called, however it moves afterwards. */
export function screenProjector(camera: THREE.Camera, width: number, height: number) {
  camera.updateMatrixWorld();
  const view = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const q = new THREE.Vector3();
  return (point: THREE.Vector3) => {
    q.copy(point).applyMatrix4(view);
    return { x: ((q.x + 1) / 2) * width, y: ((1 - q.y) / 2) * height };
  };
}

/**
 * Whether the element has a vertex at this plan position. Only the clicked element is known to be in view, so a
 * corner it does not have may be one hidden behind it.
 */
export async function hasCornerAt(model: SnapModel, id: number, corner: { x: number; z: number }): Promise<boolean> {
  const [meshes] = await model.getItemsGeometry([id]);
  const edges = edgesOf((meshes ?? []) as Parameters<typeof edgesOf>[0]);
  for (let i = 0; i < edges.length; i += 3) {
    if (Math.hypot(edges[i] - corner.x, edges[i + 2] - corner.z) <= 0.01) return true;
  }
  return false;
}
