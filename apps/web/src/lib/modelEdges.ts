// Element outlines drawn over the loaded model. One line object for the whole model keeps it to a single
// draw call; the renderer's section cut applies to it like to the rest of the scene.
import * as THREE from 'three';

interface MeshData { positions?: ArrayLike<number>; indices?: ArrayLike<number>; transform?: { elements: ArrayLike<number> } }
interface GeometrySource {
  getItemsIdsWithGeometry(): Promise<number[]>;
  getItemsGeometry(localIds: number[]): Promise<unknown[]>;
}

const MAX_ELEMENTS = 5000;
const MAX_VALUES = 3_000_000; // 500k line segments
const BATCH = 200;
// Mid slate-blue: reads against both the light wall faces and the dark viewer background.
const EDGE_COLOUR = 0x4f7cac;

export function edgesOf(meshes: MeshData[]): Float32Array {
  const values: number[] = [];
  for (const mesh of meshes) {
    if (!mesh.positions || !mesh.indices) continue;
    const solid = new THREE.BufferGeometry();
    solid.setAttribute('position', new THREE.BufferAttribute(new Float32Array(mesh.positions), 3));
    solid.setIndex(Array.from(mesh.indices));
    const edges = new THREE.EdgesGeometry(solid, 30);
    if (mesh.transform) edges.applyMatrix4(new THREE.Matrix4().fromArray(Array.from(mesh.transform.elements)));
    for (const value of edges.getAttribute('position').array) values.push(value);
    edges.dispose();
    solid.dispose();
  }
  return new Float32Array(values);
}

/**
 * The outlines lie exactly on the faces, so from inside a room they lose the depth test against them.
 * Pulling each vertex 0.3% towards the eye keeps it on the same pixel and puts it just in front.
 */
function edgeMaterial() {
  const material = new THREE.LineBasicMaterial({ color: EDGE_COLOUR });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\nmvPosition.xyz *= 0.997;\ngl_Position = projectionMatrix * mvPosition;',
    );
  };
  return material;
}

/** A 1 m grid under the model, so up, down and distance stay readable from inside it. */
export function floorGrid(box: THREE.Box3): THREE.GridHelper {
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  const span = Math.min(200, Math.ceil(Math.max(size.x, size.z) * 1.5));
  const grid = new THREE.GridHelper(span, span, 0x33486b, 0x22314d);
  grid.position.set(centre.x, box.min.y - 0.02, centre.z);
  return grid;
}

export class ModelEdges {
  private readonly byElement = new Map<number, Float32Array>();
  private hidden = new Set<number>();
  readonly object = new THREE.LineSegments(new THREE.BufferGeometry(), edgeMaterial());

  async build(model: GeometrySource, cancelled: () => boolean) {
    const ids = await model.getItemsIdsWithGeometry();
    // Large models are left without outlines rather than slowed down or half outlined.
    if (ids.length > MAX_ELEMENTS) return;
    let total = 0;
    for (let i = 0; i < ids.length; i += BATCH) {
      const batch = ids.slice(i, i + BATCH);
      const geometry = await model.getItemsGeometry(batch);
      if (cancelled()) return;
      for (let j = 0; j < batch.length; j++) {
        const edges = edgesOf((geometry[j] ?? []) as MeshData[]);
        total += edges.length;
        if (total > MAX_VALUES) { this.byElement.clear(); return; }
        this.byElement.set(batch[j], edges);
      }
    }
    this.redraw();
  }

  setHidden(localIds: Set<number>) {
    this.hidden = localIds;
    this.redraw();
  }

  private redraw() {
    const shown = [...this.byElement].filter(([id]) => !this.hidden.has(id)).map(([, edges]) => edges);
    const positions = new Float32Array(shown.reduce((n, e) => n + e.length, 0));
    let offset = 0;
    for (const edges of shown) { positions.set(edges, offset); offset += edges.length; }
    this.object.geometry.dispose();
    this.object.geometry = new THREE.BufferGeometry();
    this.object.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  }

  dispose() {
    this.object.removeFromParent();
    this.object.geometry.dispose();
    (this.object.material as THREE.Material).dispose();
  }
}
