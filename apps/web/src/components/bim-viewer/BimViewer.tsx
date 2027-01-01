import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import * as OBC from '@thatopen/components';
// Bundled with the app so loading a model never depends on a third-party CDN
// (OBC.FragmentsManager.getWorker() downloads this same file from unpkg.com).
import fragmentsWorkerUrl from '@thatopen/fragments/worker?url';
import { median, storeyElements, type FloorLevel } from '../../lib/floorDatum';
import { ModelEdges, floorGrid } from '../../lib/modelEdges';
import { hasCornerAt, screenProjector, snapCandidates } from '../../lib/snapCandidates';
import { snapToCorner } from '../../lib/registrationAids';

function viewerErrorMessage(err: unknown): string {
  const status = /HTTP (\d{3})/.exec(err instanceof Error ? err.message : '')?.[1];
  if (status) return `The 3D model could not be downloaded (HTTP ${status}). Refresh the page to try again.`;
  return 'The 3D model could not be opened. Refresh the page; if it fails again, re-import the IFC file.';
}

export interface CameraVector {
  x: number;
  y: number;
  z: number;
}

export interface CameraState {
  position: CameraVector;
  target: CameraVector;
}

export interface BimViewerHandle {
  fitToModel: () => void;
  // Resolves false if the guid can't be resolved yet (e.g. the model is
  // still loading) so a caller can retry, rather than silently no-op-ing.
  selectByGuid: (guid: string) => Promise<boolean>;
  // Null before the world/camera exists yet (e.g. called before load).
  getCameraState: () => CameraState | null;
  setCameraState: (state: CameraState, animate?: boolean) => void;
  // A PNG data URL of the current frame, for attaching to an issue as a
  // "this is the view I was looking at" screenshot. Null if the renderer
  // isn't ready yet.
  getScreenshotDataUrl: () => string | null;
  // F2: a persistent, multi-colour status overlay (one colour per status
  // bucket), independent of click-to-select highlighting below. Known
  // overlap: selecting an element that's also part of the overlay
  // temporarily shows the selection colour, then reverts to no colour
  // (not back to its status colour) on deselect; reapplying the overlay
  // is the workaround until these two highlight layers are unified.
  applyStatusOverlay: (groups: Array<{ guids: string[]; color: string }>) => Promise<void>;
  clearStatusOverlay: () => Promise<void>;
  // Hides exactly these elements (e.g. elements marked for deletion in the
  // editor) and shows any that were hidden by an earlier call.
  setHiddenGuids: (guids: string[]) => Promise<void>;
  // Stand at a camera position and look along a heading (degrees, atan2(z, x)). Dragging then looks around
  // from that spot until exitStationView or fitToModel.
  lookFrom: (position: CameraVector, headingDeg: number, pitchDeg: number, fovDeg: number) => void;
  exitStationView: () => void;
  getElementCenter: (guid: string) => Promise<CameraVector | null>;
  // Cuts away everything above this model height; null removes the cut.
  setSectionHeight: (y: number | null) => void;
  // Diagonal of the building's footprint in metres; null until loaded.
  getFootprint: () => number | null;
  // Lowest and highest model height, for the section slider; null until loaded.
  getHeightRange: () => { min: number; max: number } | null;
  // Floor height of each storey, from the undersides of its walls; empty if the model has no storeys.
  getStoreyFloors: () => Promise<FloorLevel[]>;
}

// A clicked model point. baseY is the underside of the element that was hit, used to find its floor.
export interface PickedPoint extends CameraVector {
  baseY?: number;
  /** True when the point was moved onto a corner of the clicked element; 'crowded' when corners were too close to choose. */
  snapped?: boolean | 'crowded';
}

export interface BimMarker extends CameraVector {
  id: string;
  label: string;
  tone?: 'station' | 'active' | 'point';
  // Short text drawn in the marker, e.g. the registration point number.
  text?: string;
}

interface BimViewerProps {
  fragmentsUrl: string;
  onSelect?: (guid: string | null) => void;
  // Fires once after the model has loaded AND the initial fit-to-model has
  // run; the reliable point after which nothing else will move the
  // camera on its own, so callers doing their own camera restoration
  // (e.g. reopening an issue's captured view) know their call won't get
  // silently overwritten by the load sequence's own positioning.
  onModelReady?: () => void;
  // The model point under each click that hits geometry.
  onPick?: (point: PickedPoint) => void;
  markers?: BimMarker[];
  onMarkerClick?: (id: string) => void;
  // Direction changes the user makes by dragging while in station view.
  onLook?: (headingDeg: number, pitchDeg: number, fovDeg: number) => void;
  // Draw element outlines, so walls and corners can be told apart from inside the model.
  showEdges?: boolean;
  // Move picked points onto a corner of the clicked element when the cursor is within a few pixels of one.
  snapCorners?: boolean;
  // The caller keeps a selection of many elements and paints it with applyStatusOverlay, so a click
  // only reports the element (onSelect) and paints nothing itself.
  multiSelect?: boolean;
}

// Core BIM model viewer. Loads a pre-generated Fragments file (never parses
// IFC in the browser; see engineering-review/IFC_ARCHITECTURE_PROPOSAL.md).
// Scope note: this delivers orbit navigation, click-to-select with
// highlight, search-driven selection, fit-to-model, a look-around view from a
// camera position, a horizontal section cut and hide/show. Walk/first-person
// mode, section boxes, explode, transparency,
// and storey/discipline/category filters are real, separately-scoped
// enhancements on top of this foundation; not implemented here, and not
// silently stubbed either. See engineering-review/archive/MASTER_BACKLOG.md for status.
export const BimViewer = forwardRef<BimViewerHandle, BimViewerProps>(function BimViewer(
  { fragmentsUrl, onSelect, onModelReady, onPick, markers, onMarkerClick, onLook, showEdges, snapCorners, multiSelect },
  ref,
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const worldRef = useRef<OBC.SimpleWorld<OBC.SimpleScene, OBC.OrthoPerspectiveCamera, OBC.SimpleRenderer> | null>(null);
  const fragmentsRef = useRef<OBC.FragmentsManager | null>(null);
  const modelIdRef = useRef<string>('main');
  const highlightedRef = useRef<OBC.ModelIdMap>({});
  const statusOverlayGroupsRef = useRef<OBC.ModelIdMap[]>([]);
  const componentsRef = useRef<OBC.Components | null>(null);
  // Overlay changes run one at a time: a second one starting early would leave the first one's colours behind.
  const overlayQueueRef = useRef<Promise<void>>(Promise.resolve());
  const hiddenRef = useRef<OBC.ModelIdMap>({});
  const edgesRef = useRef<ModelEdges | null>(null);
  // Latest callbacks and markers for listeners registered once per model.
  const live = useRef({ onSelect, onPick, onLook, markers, snapCorners, multiSelect });
  live.current = { onSelect, onPick, onLook, markers, snapCorners, multiSelect };
  const stationViewRef = useRef(false);
  const markerLayerRef = useRef<HTMLDivElement>(null);

  // Wheel and pinch move the camera in orbit; at a camera position they zoom the lens instead.
  const orbitZoomRef = useRef<{ wheel: unknown; two: unknown; near: number } | null>(null);

  function exitStationView() {
    const world = worldRef.current;
    if (!world || !stationViewRef.current) return;
    stationViewRef.current = false;
    const controls = world.camera.controls;
    controls.azimuthRotateSpeed = 1;
    controls.polarRotateSpeed = 1;
    const camera = world.camera.three as THREE.PerspectiveCamera;
    if (orbitZoomRef.current) {
      controls.mouseButtons.wheel = orbitZoomRef.current.wheel as typeof controls.mouseButtons.wheel;
      controls.touches.two = orbitZoomRef.current.two as typeof controls.touches.two;
      camera.near = orbitZoomRef.current.near;
      orbitZoomRef.current = null;
    }
    camera.fov = 60;
    camera.updateProjectionMatrix();
    delete containerRef.current?.dataset.fov;
  }

  async function clearHighlight() {
    const fragments = fragmentsRef.current;
    if (!fragments || Object.keys(highlightedRef.current).length === 0) return;
    await fragments.resetHighlight(highlightedRef.current);
    highlightedRef.current = {};
  }

  async function highlightModelIdMap(modelIdMap: OBC.ModelIdMap) {
    const fragments = fragmentsRef.current;
    if (!fragments) return;
    await clearHighlight();
    await fragments.highlight({ color: new THREE.Color('#3b82f6'), renderedFaces: 0, opacity: 1, transparent: false }, modelIdMap);
    highlightedRef.current = modelIdMap;
  }

  async function clearStatusOverlay() {
    const fragments = fragmentsRef.current;
    if (!fragments) return;
    for (const modelIdMap of statusOverlayGroupsRef.current) {
      await fragments.resetHighlight(modelIdMap);
    }
    statusOverlayGroupsRef.current = [];
  }

  function queueOverlay(task: () => Promise<void>): Promise<void> {
    const run = overlayQueueRef.current.then(task);
    overlayQueueRef.current = run.catch(() => {});
    return run;
  }

  useImperativeHandle(ref, () => ({
    fitToModel: () => {
      const world = worldRef.current;
      const fragments = fragmentsRef.current;
      if (!world || !fragments) return;
      // world.meshes is never populated by our own loading code (we only add
      // model.object to the scene graph directly), so it's always empty;
      // read the box straight from the loaded model instead, same as the
      // initial-load fit.
      const model = fragments.list.get(modelIdRef.current);
      if (!model) return;
      exitStationView();
      const box = model.box;
      if (!box.isEmpty()) world.camera.controls.fitToBox(box, true);
    },
    lookFrom: (position, headingDeg, pitchDeg, fovDeg) => {
      const world = worldRef.current;
      if (!world) return;
      stationViewRef.current = true;
      const controls = world.camera.controls;
      orbitZoomRef.current ??= { wheel: controls.mouseButtons.wheel, two: controls.touches.two, near: (world.camera.three as THREE.PerspectiveCamera).near };
      controls.mouseButtons.wheel = 0 as typeof controls.mouseButtons.wheel;
      controls.touches.two = 0 as typeof controls.touches.two;
      controls.minDistance = 0.01;
      // Orbiting a point just ahead of the eye looks around; negative speed makes the drag match a panorama.
      controls.azimuthRotateSpeed = -0.3;
      controls.polarRotateSpeed = -0.3;
      const heading = THREE.MathUtils.degToRad(headingDeg);
      const pitch = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(pitchDeg, -85, 85));
      const d = 0.05;
      controls.setLookAt(
        position.x, position.y, position.z,
        position.x + d * Math.cos(pitch) * Math.cos(heading), position.y + d * Math.sin(pitch), position.z + d * Math.cos(pitch) * Math.sin(heading),
        false,
      );
      const camera = world.camera.three as THREE.PerspectiveCamera;
      camera.fov = fovDeg;
      if (containerRef.current) containerRef.current.dataset.fov = String(Math.round(fovDeg));
      camera.near = 0.05;
      camera.updateProjectionMatrix();
    },
    exitStationView,
    getElementCenter: async (guid) => {
      const fragments = fragmentsRef.current;
      const model = fragments?.list.get(modelIdRef.current);
      if (!fragments || !model) return null;
      const map = await fragments.guidsToModelIdMap([guid]);
      const ids = map[modelIdRef.current];
      if (!ids?.size) return null;
      const box = await model.getMergedBox([...ids]);
      if (box.isEmpty()) return null;
      const c = box.getCenter(new THREE.Vector3());
      return { x: c.x, y: c.y, z: c.z };
    },
    getHeightRange: () => {
      const box = fragmentsRef.current?.list.get(modelIdRef.current)?.box;
      return box && !box.isEmpty() ? { min: box.min.y, max: box.max.y } : null;
    },
    getFootprint: () => {
      const box = fragmentsRef.current?.list.get(modelIdRef.current)?.box;
      if (!box || box.isEmpty()) return null;
      const size = box.getSize(new THREE.Vector3());
      return Math.hypot(size.x, size.z);
    },
    getStoreyFloors: async () => {
      const model = fragmentsRef.current?.list.get(modelIdRef.current);
      if (!model) return [];
      const floors: FloorLevel[] = [];
      for (const storey of storeyElements(await model.getSpatialStructure())) {
        const walls = storey.elements.filter((e) => /^IFC(WALL|COLUMN)/i.test(e.category));
        const ids = (walls.length ? walls : storey.elements).map((e) => e.localId);
        if (!ids.length) continue;
        const boxes = await model.getBoxes(ids);
        const bases = boxes.filter((b) => !b.isEmpty()).map((b) => b.min.y);
        if (!bases.length) continue;
        const [data] = await model.getItemsData([storey.localId]);
        const name = (data?.Name as { value?: unknown } | undefined)?.value;
        floors.push({ id: String(storey.localId), name: typeof name === 'string' && name ? name : `Storey ${floors.length + 1}`, y: median(bases) });
      }
      return floors.sort((a, b) => a.y - b.y);
    },
    setSectionHeight: (y) => {
      const world = worldRef.current;
      if (!world?.renderer) return;
      world.renderer.three.clippingPlanes = y === null ? [] : [new THREE.Plane(new THREE.Vector3(0, -1, 0), y)];
      fragmentsRef.current?.core.update(true);
    },
    selectByGuid: async (guid: string) => {
      const fragments = fragmentsRef.current;
      if (!fragments) return false;
      const modelIdMap = await fragments.guidsToModelIdMap([guid]);
      if (Object.keys(modelIdMap).length === 0) return false;
      await highlightModelIdMap(modelIdMap);
      return true;
    },
    getCameraState: () => {
      const world = worldRef.current;
      if (!world) return null;
      const position = world.camera.controls.getPosition(new THREE.Vector3());
      const target = world.camera.controls.getTarget(new THREE.Vector3());
      return {
        position: { x: position.x, y: position.y, z: position.z },
        target: { x: target.x, y: target.y, z: target.z },
      };
    },
    setCameraState: (state, animate = false) => {
      const world = worldRef.current;
      if (!world) return;
      world.camera.controls.setLookAt(
        state.position.x, state.position.y, state.position.z,
        state.target.x, state.target.y, state.target.z,
        animate,
      );
    },
    getScreenshotDataUrl: () => {
      const world = worldRef.current;
      if (!world || !world.renderer) return null;
      // Force a render immediately before reading the canvas; toDataURL()
      // reads whatever is currently in the drawing buffer, and without a
      // render call right beforehand that can be stale or blank depending
      // on when the browser last painted.
      world.renderer.three.render(world.scene.three, world.camera.three);
      return world.renderer.three.domElement.toDataURL('image/png');
    },
    applyStatusOverlay: (groups) => queueOverlay(async () => {
      const fragments = fragmentsRef.current;
      if (!fragments) return;
      await clearStatusOverlay();
      const maps: OBC.ModelIdMap[] = [];
      for (const group of groups) {
        if (group.guids.length === 0) continue;
        const modelIdMap = await fragments.guidsToModelIdMap(group.guids);
        if (Object.keys(modelIdMap).length === 0) continue;
        await fragments.highlight({ color: new THREE.Color(group.color), renderedFaces: 0, opacity: 1, transparent: false }, modelIdMap);
        maps.push(modelIdMap);
      }
      statusOverlayGroupsRef.current = maps;
    }),
    clearStatusOverlay: () => queueOverlay(clearStatusOverlay),
    setHiddenGuids: async (guids) => {
      const fragments = fragmentsRef.current;
      const components = componentsRef.current;
      if (!fragments || !components) return;
      const hider = components.get(OBC.Hider);
      if (Object.keys(hiddenRef.current).length > 0) await hider.set(true, hiddenRef.current);
      hiddenRef.current = {};
      const modelIdMap = guids.length ? await fragments.guidsToModelIdMap(guids) : {};
      edgesRef.current?.setHidden(modelIdMap[modelIdRef.current] ?? new Set());
      if (Object.keys(modelIdMap).length === 0) return;
      await hider.set(false, modelIdMap);
      hiddenRef.current = modelIdMap;
    },
  }));

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let disposed = false;

    const components = new OBC.Components();
    componentsRef.current = components;
    const worlds = components.get(OBC.Worlds);
    const world = worlds.create<OBC.SimpleScene, OBC.OrthoPerspectiveCamera, OBC.SimpleRenderer>();
    world.scene = new OBC.SimpleScene(components);
    world.renderer = new OBC.SimpleRenderer(components, container);
    world.camera = new OBC.OrthoPerspectiveCamera(components);
    world.scene.setup();
    world.scene.three.background = null;
    worldRef.current = world;

    // The camera-controls library defaults wheel-zoom to "dolly to cursor":
    // each scroll tick recomputes the orbit target from a ray through the
    // mouse position, not just the camera distance. Confirmed by direct
    // reproduction: once the cursor isn't dead-centered on the model (the
    // normal case for a small/off-center model in a large viewport), this
    // walks the target away from the model within a handful of scroll
    // ticks; this is "zoom loses the model". Disabling it makes wheel-zoom
    // dolly straight along the current view axis, always toward the target
    // that was last explicitly set (e.g. by fitToBox), regardless of cursor
    // position; standard, predictable CAD-viewer zoom behavior.
    world.camera.controls.dollyToCursor = false;

    // ROOT CAUSE of "extreme zoom loses the model" (both zoom-in and
    // zoom-out), confirmed by direct, deterministic reproduction: the
    // camera-controls library defaults `infinityDolly` to true. Once the
    // dolly distance would go past minDistance or maxDistance, instead of
    // clamping the distance and stopping, infinityDolly keeps *translating
    // both the camera and the orbit target* together in the current view
    // direction, unbounded. Reproduced with 100 zoom-in ticks past
    // minDistance: target walked from the model's center to ~16 units past
    // the model's own bounding box. Reproduced with 200 zoom-out ticks past
    // maxDistance: target walked over 42,000 units away. With
    // infinityDolly=false, the same test sequences (including 100 zoom-in
    // ticks, 200 zoom-out ticks, and 80 interleaved rotate+zoom cycles) left
    // the target byte-for-byte unchanged from its original fitted value;
    // the camera simply stops at min/maxDistance instead of flying through
    // the model into empty space.
    world.camera.controls.infinityDolly = false;

    components.init();

    const fragments = components.get(OBC.FragmentsManager);
    fragmentsRef.current = fragments;

    // fragments.raycast() expects `mouse` in raw viewport (clientX/clientY)
    // coordinates; it does its own `element.getBoundingClientRect()`
    // subtraction internally. Subtracting the container's offset here too,
    // on top of that, double-counts it and sends every ray off by however
    // far the canvas sits from the browser's left/top edge (here: a full
    // sidebar + header's worth): effectively never hitting real geometry
    // once the viewer isn't flush against the viewport corner. Pass the
    // raw client coordinates straight through.
    //
    // Thin elements (conduit, cable, rebar) are still only a couple of
    // screen pixels wide even with correct math, so a single raycast can
    // miss them by a pixel; retry in a small ring around the click point
    // as a cheap fallback (only on an actual miss).
    async function raycastWithTolerance(clientX: number, clientY: number) {
      const offsets: [number, number][] = [
        [0, 0],
        [3, 0], [-3, 0], [0, 3], [0, -3],
        [3, 3], [-3, 3], [3, -3], [-3, -3],
        [6, 0], [-6, 0], [0, 6], [0, -6],
      ];
      for (const [dx, dy] of offsets) {
        const mouse = new THREE.Vector2(clientX + dx, clientY + dy);
        const result = await fragments.raycast({
          camera: world.camera.three,
          mouse,
          dom: world.renderer!.three.domElement,
        });
        if (result) return result;
      }
      return null;
    }

    let latestClick = 0;
    async function handlePointerClick(event: PointerEvent) {
      if (disposed) return;
      const click = ++latestClick;
      // The view as it was clicked: the camera may still be moving while the geometry is read.
      const canvasRect = world.renderer?.three.domElement.getBoundingClientRect?.();
      const toScreen = live.current.snapCorners && canvasRect
        ? screenProjector(world.camera.three, canvasRect.width, canvasRect.height) : null;
      const result = await raycastWithTolerance(event.clientX, event.clientY);

      await clearHighlight();

      if (!result) {
        live.current.onSelect?.(null);
        return;
      }
      if (live.current.onPick) {
        const picked: PickedPoint = { x: result.point.x, y: result.point.y, z: result.point.z };
        const hitModel = fragments.list.get(result.fragments.modelId);
        const box = await hitModel?.getMergedBox?.([result.localId]);
        if (box && !box.isEmpty()) picked.baseY = box.min.y;
        if (toScreen && canvasRect && hitModel) {
          try {
            const cursor = { x: event.clientX - canvasRect.left, y: event.clientY - canvasRect.top };
            const vertices = await snapCandidates(
              hitModel, hiddenRef.current[result.fragments.modelId] ?? new Set<number>(),
              world.renderer!.three.clippingPlanes ?? [], picked.y, cursor, toScreen,
            );
            let corner = vertices ? snapToCorner(vertices, picked, cursor, toScreen) : 'crowded';
            if (corner && corner !== 'crowded' && !(await hasCornerAt(hitModel, result.localId, corner))) corner = 'crowded';
            if (corner && corner !== 'crowded') Object.assign(picked, corner);
            picked.snapped = corner === 'crowded' ? 'crowded' : Boolean(corner);
          } catch (err) {
            console.warn('Corner snapping unavailable', err);
            picked.snapped = false;
          }
        }
        // A later click must not be overtaken by an earlier, slower one.
        if (disposed || click !== latestClick) return;
        live.current.onPick(picked);
      }

      const modelIdMap: OBC.ModelIdMap = { [result.fragments.modelId]: new Set([result.localId]) };
      if (!live.current.multiSelect) await highlightModelIdMap(modelIdMap);

      const guids = await fragments.modelIdMapToGuids(modelIdMap);
      live.current.onSelect?.(guids[0] ?? null);
    }

    // A drag that orbits the camera also ends in a click; only a still press selects.
    let downAt: { x: number; y: number } | null = null;
    function handlePointerDown(event: PointerEvent) { downAt = { x: event.clientX, y: event.clientY }; }
    function handleStillClick(event: PointerEvent) {
      if (downAt && Math.hypot(event.clientX - downAt.x, event.clientY - downAt.y) > 5) return;
      void handlePointerClick(event);
    }
    container.addEventListener('pointerdown', handlePointerDown);
    container.addEventListener('click', handleStillClick);

    // Markers are HTML placed over the canvas, re-projected every frame.
    let markerFrame = 0;
    const projected = new THREE.Vector3();
    function placeMarkers() {
      markerFrame = requestAnimationFrame(placeMarkers);
      const layer = markerLayerRef.current;
      if (!layer || !container) return;
      const list = live.current.markers ?? [];
      for (const element of Array.from(layer.children) as HTMLElement[]) {
        const marker = list.find((m) => m.id === element.dataset.id);
        if (!marker) continue;
        projected.set(marker.x, marker.y, marker.z).project(world.camera.three);
        const visible = projected.z > -1 && projected.z < 1;
        element.style.display = visible ? '' : 'none';
        element.style.left = `${((projected.x + 1) / 2) * container.clientWidth}px`;
        element.style.top = `${((1 - projected.y) / 2) * container.clientHeight}px`;
      }
    }
    placeMarkers();

    function onUserLook() {
      if (!stationViewRef.current) return;
      const direction = world.camera.three.getWorldDirection(new THREE.Vector3());
      live.current.onLook?.(
        THREE.MathUtils.radToDeg(Math.atan2(direction.z, direction.x)),
        THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(direction.y, -1, 1))),
        (world.camera.three as THREE.PerspectiveCamera).fov,
      );
    }
    world.camera.controls.addEventListener('control', onUserLook);

    const fingers = new Map<number, { x: number; y: number }>();
    let pinch: { distance: number; fov: number } | null = null;
    const spread = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
    function zoomTo(fov: number) {
      const camera = world.camera.three as THREE.PerspectiveCamera;
      camera.fov = THREE.MathUtils.clamp(fov, 20, 100);
      camera.updateProjectionMatrix();
      container!.dataset.fov = String(Math.round(camera.fov));
      onCameraControlsUpdate();
      onUserLook();
    }
    function onZoomWheel(event: WheelEvent) {
      if (!stationViewRef.current) return;
      event.preventDefault();
      zoomTo((world.camera.three as THREE.PerspectiveCamera).fov + event.deltaY * 0.04);
    }
    function onFingerDown(event: PointerEvent) {
      if (event.pointerType !== 'touch') return;
      fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (stationViewRef.current && fingers.size === 2) pinch = { distance: spread(), fov: (world.camera.three as THREE.PerspectiveCamera).fov };
    }
    function onFingerMove(event: PointerEvent) {
      if (!fingers.has(event.pointerId)) return;
      fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pinch && fingers.size === 2) zoomTo((pinch.fov * pinch.distance) / Math.max(spread(), 1));
    }
    function onFingerUp(event: PointerEvent) {
      fingers.delete(event.pointerId);
      if (fingers.size < 2) pinch = null;
    }
    container.addEventListener('wheel', onZoomWheel, { passive: false });
    container.addEventListener('pointerdown', onFingerDown);
    window.addEventListener('pointermove', onFingerMove);
    window.addEventListener('pointerup', onFingerUp);
    window.addEventListener('pointercancel', onFingerUp);

    // Drives @thatopen/fragments' camera-aware LOD/culling/streaming;
    // without this, the worker never receives a live camera frustum after
    // the initial (pre-camera) load and simply stops refining the tile set
    // it produced at load time, which is why elements that exist in the
    // .frag file never stream in. Registered once fragments.init() has run
    // (see below), removed in the effect cleanup alongside components.dispose().
    function onCameraControlsUpdate() {
      fragments.core.update();
    }

    async function loadModel() {
      try {
        await fragments.init(fragmentsWorkerUrl);
        world.camera.controls.addEventListener('update', onCameraControlsUpdate);

        const response = await fetch(fragmentsUrl);
        if (!response.ok) throw new Error(`Failed to download Fragments file (HTTP ${response.status})`);
        const buffer = await response.arrayBuffer();
        // core.load() resolves directly with the loaded FragmentsModel; use that,
        // rather than waiting on the separate onFragmentsLoaded event, which is not
        // guaranteed to fire for this specific load call.
        const model = await fragments.core.load(buffer, { modelId: modelIdRef.current });

        if (disposed) return;
        world.scene.three.add(model.object);

        // Register the live camera with the model so the worker has a
        // frustum to compute LOD/culling/streaming against, then force an
        // immediate refresh rather than waiting for the next camera move;
        // matches @thatopen/fragments' own canonical usage pattern.
        // Without this, picking and streaming ignore the section cut: a click on a cut-open
        // model would land on the roof that is no longer drawn.
        model.getClippingPlanesEvent = () => world.renderer?.three.clippingPlanes ?? [];
        model.useCamera(world.camera.three);
        await fragments.core.update(true);

        // Use the model's own bounding box, not one derived from `model.object`'s
        // mesh children: `@thatopen/fragments` populates those meshes asynchronously
        // (via an internal tile/view-refresh cycle) after core.load() resolves, so
        // setFromObject(model.object) here always reads an empty graph and silently
        // skips the fit, leaving the camera at its default position.
        const box = model.box;
        if (!box.isEmpty()) {
          world.camera.controls.fitToBox(box, false);
          // The camera-controls library's default maxDistance (300) is fixed and
          // unrelated to this model's actual scale. Scale it to the model's own
          // size so small and large models both get generous, but bounded,
          // zoom-out room. (The actual target-jump/fly-through bug this used to
          // be attributed to is infinityDolly, fixed above; this maxDistance
          // scaling is just sizing the zoom-out range sensibly per model.)
          const modelSize = box.getSize(new THREE.Vector3()).length();
          world.camera.controls.maxDistance = Math.max(1000, modelSize * 50);
          // Keep the far clipping plane comfortably beyond maxDistance.
          // Confirmed by direct reproduction: the camera's far plane is a
          // fixed 1000 (set in the library's setupCamera()), and the
          // maxDistance formula above floors at exactly that value; so
          // without this, reaching max zoom-out silently far-clips the whole
          // model on every load, regardless of model size.
          world.camera.three.far = world.camera.controls.maxDistance * 1.5;
          world.camera.three.updateProjectionMatrix();
        }
        setLoading(false);
        onModelReady?.();
        if (showEdges) {
          if (!box.isEmpty()) world.scene.three.add(floorGrid(box));
          const edges = new ModelEdges();
          edgesRef.current = edges;
          world.scene.three.add(edges.object);
          // Outlines are an aid only: the model stays usable if they cannot be built.
          edges.build(model, () => disposed).catch((err) => console.warn('Model outlines unavailable', err));
        }
      } catch (err) {
        console.error('Model failed to load', err);
        if (!disposed) setError(viewerErrorMessage(err));
        setLoading(false);
      }
    }
    loadModel();

    return () => {
      disposed = true;
      container.removeEventListener('pointerdown', handlePointerDown);
      container.removeEventListener('click', handleStillClick);
      cancelAnimationFrame(markerFrame);
      world.camera.controls.removeEventListener('control', onUserLook);
      container.removeEventListener('wheel', onZoomWheel);
      container.removeEventListener('pointerdown', onFingerDown);
      window.removeEventListener('pointermove', onFingerMove);
      window.removeEventListener('pointerup', onFingerUp);
      window.removeEventListener('pointercancel', onFingerUp);
      orbitZoomRef.current = null;
      world.camera.controls.removeEventListener('update', onCameraControlsUpdate);
      edgesRef.current?.dispose();
      edgesRef.current = null;
      components.dispose();
      componentsRef.current = null;
      hiddenRef.current = {};
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fragmentsUrl]);

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" />
      <div ref={markerLayerRef} className="pointer-events-none absolute inset-0 overflow-hidden">
        {(markers ?? []).map((m) => (
          <button key={m.id} data-id={m.id} type="button" onClick={() => onMarkerClick?.(m.id)} title={m.label} aria-label={m.label} style={{ display: 'none' }}
            className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 ${
              m.tone === 'active' ? 'w-5 h-5 bg-signal border-ink-100' : m.tone === 'point' ? `bg-warn border-base-950 ${m.text ? 'w-5 h-5 text-xs font-bold leading-none text-base-950' : 'w-3 h-3'}` : 'w-4 h-4 bg-blueprint border-base-950'
            }`}>{m.text}</button>
        ))}
      </div>
      {loading && !error && (
        <div className="absolute inset-0 flex items-center justify-center bg-base-950/70 text-sm text-ink-300">
          Loading model…
        </div>
      )}
      {error && (
        <div className="absolute inset-0 flex items-center justify-center bg-base-950/90 text-sm text-danger">
          {error}
        </div>
      )}
    </div>
  );
});
