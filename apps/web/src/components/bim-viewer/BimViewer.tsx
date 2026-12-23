import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import * as OBC from '@thatopen/components';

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
}

// Core BIM model viewer. Loads a pre-generated Fragments file (never parses
// IFC in the browser; see engineering-review/IFC_ARCHITECTURE_PROPOSAL.md).
// Scope note: this delivers orbit navigation, click-to-select with
// highlight, search-driven selection, and fit-to-model. Walk/first-person
// mode, section planes/box, explode, isolation, hide/show, transparency,
// and storey/discipline/category filters are real, separately-scoped
// enhancements on top of this foundation; not implemented here, and not
// silently stubbed either. See MASTER_BACKLOG.md for status.
export const BimViewer = forwardRef<BimViewerHandle, BimViewerProps>(function BimViewer(
  { fragmentsUrl, onSelect, onModelReady },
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
  const hiddenRef = useRef<OBC.ModelIdMap>({});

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
      const box = model.box;
      if (!box.isEmpty()) world.camera.controls.fitToBox(box, true);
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
    applyStatusOverlay: async (groups) => {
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
    },
    clearStatusOverlay,
    setHiddenGuids: async (guids) => {
      const fragments = fragmentsRef.current;
      const components = componentsRef.current;
      if (!fragments || !components) return;
      const hider = components.get(OBC.Hider);
      if (Object.keys(hiddenRef.current).length > 0) await hider.set(true, hiddenRef.current);
      hiddenRef.current = {};
      if (guids.length === 0) return;
      const modelIdMap = await fragments.guidsToModelIdMap(guids);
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

    async function handlePointerClick(event: PointerEvent) {
      if (disposed) return;
      const result = await raycastWithTolerance(event.clientX, event.clientY);

      await clearHighlight();

      if (!result) {
        onSelect?.(null);
        return;
      }

      const modelIdMap: OBC.ModelIdMap = { [result.fragments.modelId]: new Set([result.localId]) };
      await highlightModelIdMap(modelIdMap);

      const guids = await fragments.modelIdMapToGuids(modelIdMap);
      onSelect?.(guids[0] ?? null);
    }

    container.addEventListener('click', handlePointerClick);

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
        await fragments.init(await OBC.FragmentsManager.getWorker());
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
      } catch (err) {
        if (!disposed) setError(err instanceof Error ? err.message : 'Failed to load model');
        setLoading(false);
      }
    }
    loadModel();

    return () => {
      disposed = true;
      container.removeEventListener('click', handlePointerClick);
      world.camera.controls.removeEventListener('update', onCameraControlsUpdate);
      components.dispose();
      componentsRef.current = null;
      hiddenRef.current = {};
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fragmentsUrl]);

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" />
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
