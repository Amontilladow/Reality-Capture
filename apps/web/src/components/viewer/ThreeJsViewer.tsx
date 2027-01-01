import { useEffect, useRef, useState, useCallback } from 'react';
import * as THREE from 'three';
import type { Hotspot } from '@engineeringos/types';

interface ScreenHotspot extends Hotspot {
  screenX: number;
  screenY: number;
  visible: boolean;
}

const LOAD_TIMEOUT_MS = 60_000;
const LOUPE_PX = 176;
const LOUPE_ZOOM = 3;

export function ThreeJsViewer({
  imageUrl,
  hotspots,
  onHotspotClick,
  initialYaw,
  view,
  onViewChange,
  onRetry,
  loupe = false,
  snapshotRef,
  video = false,
}: {
  imageUrl: string;
  /** The URL is a stitched 360° video rather than a photo. */
  video?: boolean;
  hotspots: Hotspot[];
  onHotspotClick?: (hotspot: Hotspot) => void;
  // Optional real-world-bearing-continuation yaw (degrees), set by callers
  // (e.g. BuildLens) that track compass-heading continuity across capture
  // switches. Purely additive/opt-in; when omitted, behavior is identical
  // to before this prop existed (state.current.lon is left untouched).
  initialYaw?: number;
  /** Drive the view from outside (BIM + Reality). A new object applies it; it does not call onViewChange. */
  view?: { lon: number; lat: number; fov?: number };
  /** Called for changes the user makes by dragging or zooming. */
  onViewChange?: (view: { lon: number; lat: number; fov: number }) => void;
  /** Called on retry, so the caller can fetch a fresh link (signed links expire). */
  onRetry?: () => void;
  /** Magnify the photo under the cursor or finger. */
  loupe?: boolean;
  /** Filled with a function that returns the current view as a PNG data URL. */
  snapshotRef?: React.MutableRefObject<(() => string) | null>;
}) {
  const loupeCanvas = useRef<HTMLCanvasElement>(null);
  const cursor = useRef<{ x: number; y: number } | null>(null);
  const loupeOn = useRef(loupe);
  loupeOn.current = loupe;
  const containerRef = useRef<HTMLDivElement>(null);
  const [screenHotspots, setScreenHotspots] = useState<ScreenHotspot[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // Mutable interaction state kept outside React render cycle for performance.
  const state = useRef({ lon: 0, lat: 0, onPointerDownLon: 0, onPointerDownLat: 0, onPointerDownX: 0, onPointerDownY: 0, isDown: false });

  const onViewChangeRef = useRef(onViewChange);
  onViewChangeRef.current = onViewChange;
  const fovRef = useRef(75);
  useEffect(() => {
    if (!view) return;
    state.current.lon = view.lon;
    state.current.lat = view.lat;
    if (view.fov !== undefined) fovRef.current = view.fov;
  }, [view]);
  const viewRef = useRef(view);
  viewRef.current = view;

  const player = useRef<HTMLVideoElement | null>(null);
  const [playing, setPlaying] = useState(false);

  const resetView = useCallback(() => {
    state.current.lon = 0;
    state.current.lat = 0;
    fovRef.current = 75;
    onViewChangeRef.current?.({ lon: 0, lat: 0, fov: 75 });
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // Applied once per imageUrl change, before the first animate() frame;
    // this is the only place state.current.lon is set from outside the
    // pointer-drag handlers. When initialYaw is undefined (every call site
    // except BuildLens), this is a no-op and state.current.lon keeps
    // whatever value pointer-dragging left it at, exactly as before this
    // prop existed.
    if (initialYaw != null) state.current.lon = initialYaw;

    let width = container.clientWidth;
    let height = container.clientHeight;

    const camera = new THREE.PerspectiveCamera((fovRef.current = viewRef.current?.fov ?? 75), width / height, 1, 1100);
    const scene = new THREE.Scene();

    const geometry = new THREE.SphereGeometry(500, 60, 40);
    geometry.scale(-1, 1, 1); // view from inside

    const material = new THREE.MeshBasicMaterial({ color: 0x182631 });
    const mesh = new THREE.Mesh(geometry, material);
    scene.add(mesh);

    // Callbacks of an earlier photo must never touch this one.
    let stale = false;
    setLoading(true);
    setFailed(false);
    const fail = () => {
      if (stale) return;
      setLoading(false);
      setFailed(true);
    };
    // A request that never answers would otherwise show "Loading" for ever.
    const timeout = window.setTimeout(fail, LOAD_TIMEOUT_MS);

    const show = (texture: THREE.Texture) => {
      window.clearTimeout(timeout);
      setFailed(false);
      texture.colorSpace = THREE.SRGBColorSpace;
      // The dark placeholder colour would otherwise multiply the photo and render it almost black.
      material.color.set(0xffffff);
      material.map = texture;
      material.needsUpdate = true;
      setLoading(false);
    };
    const broken = () => {
      window.clearTimeout(timeout);
      fail();
    };
    let clip: HTMLVideoElement | null = null;
    if (video) {
      clip = document.createElement('video');
      clip.crossOrigin = 'anonymous';
      clip.playsInline = true;
      clip.loop = true;
      clip.preload = 'auto';
      clip.onloadeddata = () => { if (!stale && !material.map) show(new THREE.VideoTexture(clip!)); };
      clip.onerror = () => { if (!stale) broken(); };
      clip.onplay = () => setPlaying(true);
      clip.onpause = () => setPlaying(false);
      clip.src = imageUrl;
      player.current = clip;
      setPlaying(false);
    } else {
      new THREE.TextureLoader().load(imageUrl, (texture) => {
        if (stale) { texture.dispose(); return; }
        show(texture);
      }, undefined, broken);
    }

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);

    // Two fingers zoom; one finger turns.
    const fingers = new Map<number, { x: number; y: number }>();
    let pinch: { distance: number; fov: number } | null = null;
    const spread = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
    function zoomTo(fov: number) {
      fovRef.current = THREE.MathUtils.clamp(fov, 20, 100);
      onViewChangeRef.current?.({ lon: state.current.lon, lat: state.current.lat, fov: fovRef.current });
    }
    function onPointerDown(e: PointerEvent) {
      if (e.pointerType === 'touch') {
        fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (fingers.size === 2) {
          state.current.isDown = false;
          pinch = { distance: spread(), fov: fovRef.current };
          return;
        }
      }
      state.current.isDown = true;
      state.current.onPointerDownX = e.clientX;
      state.current.onPointerDownY = e.clientY;
      state.current.onPointerDownLon = state.current.lon;
      state.current.onPointerDownLat = state.current.lat;
    }
    function onPointerMove(e: PointerEvent) {
      if (fingers.has(e.pointerId)) fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch) {
        if (fingers.size === 2) zoomTo((pinch.fov * pinch.distance) / Math.max(spread(), 1));
        return;
      }
      if (!state.current.isDown) return;
      state.current.lon = (state.current.onPointerDownX - e.clientX) * 0.15 + state.current.onPointerDownLon;
      state.current.lat = (e.clientY - state.current.onPointerDownY) * 0.15 + state.current.onPointerDownLat;
      onViewChangeRef.current?.({ lon: state.current.lon, lat: state.current.lat, fov: fovRef.current });
    }
    function onPointerUp(e: PointerEvent) {
      fingers.delete(e.pointerId);
      if (fingers.size < 2) pinch = null;
      state.current.isDown = false;
    }
    function onWheel(e: WheelEvent) {
      e.preventDefault();
      zoomTo(fovRef.current + e.deltaY * 0.04);
    }
    function onResize() {
      if (!container) return;
      width = container.clientWidth;
      height = container.clientHeight;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
    }

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    renderer.domElement.style.touchAction = 'none';
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('resize', onResize);
    const onHover = (e: PointerEvent) => {
      const box = renderer.domElement.getBoundingClientRect();
      cursor.current = { x: e.clientX - box.left, y: e.clientY - box.top };
    };
    const onLeave = () => { cursor.current = null; };
    renderer.domElement.addEventListener('pointermove', onHover);
    renderer.domElement.addEventListener('pointerdown', onHover);
    renderer.domElement.addEventListener('pointerleave', onLeave);
    if (snapshotRef) snapshotRef.current = () => { renderer.render(scene, camera); return renderer.domElement.toDataURL('image/png'); };

    // The loupe is rendered from the photo itself with a narrower view, so it shows real detail, not stretched pixels.
    function drawLoupe() {
      const lens = loupeCanvas.current;
      const at = cursor.current;
      if (!lens) return;
      lens.style.display = loupeOn.current && at ? 'block' : 'none';
      const ctx = loupeOn.current && at ? lens.getContext('2d') : null;
      if (!ctx || !at) return;
      const w = width / LOUPE_ZOOM;
      const h = height / LOUPE_ZOOM;
      camera.setViewOffset(width, height, at.x - w / 2, at.y - h / 2, w, h);
      renderer.render(scene, camera);
      camera.clearViewOffset();
      const dpr = renderer.getPixelRatio();
      const size = LOUPE_PX * dpr;
      ctx.drawImage(renderer.domElement, (width * dpr - size) / 2, (height * dpr - size) / 2, size, size, 0, 0, LOUPE_PX, LOUPE_PX);
      lens.style.left = `${at.x - LOUPE_PX / 2}px`;
      lens.style.top = `${at.y - LOUPE_PX / 2}px`;
    }
    // Split layouts resize the pane without resizing the window.
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
    observer?.observe(container);

    const target = new THREE.Vector3();
    const hotspotVec = new THREE.Vector3();

    function hotspotToVector3(yawDeg: number, pitchDeg: number, radius: number) {
      const phi = THREE.MathUtils.degToRad(90 - pitchDeg);
      const theta = THREE.MathUtils.degToRad(yawDeg);
      return new THREE.Vector3(
        radius * Math.sin(phi) * Math.cos(theta),
        radius * Math.cos(phi),
        radius * Math.sin(phi) * Math.sin(theta),
      );
    }

    let raf = 0;
    function animate() {
      raf = requestAnimationFrame(animate);
      if (camera.fov !== fovRef.current || !renderer.domElement.dataset.fov) {
        camera.fov = fovRef.current;
        camera.updateProjectionMatrix();
        renderer.domElement.dataset.fov = String(Math.round(camera.fov));
      }

      state.current.lat = Math.max(-85, Math.min(85, state.current.lat));
      const phi = THREE.MathUtils.degToRad(90 - state.current.lat);
      const theta = THREE.MathUtils.degToRad(state.current.lon);

      target.x = 500 * Math.sin(phi) * Math.cos(theta);
      target.y = 500 * Math.cos(phi);
      target.z = 500 * Math.sin(phi) * Math.sin(theta);
      camera.lookAt(target);

      drawLoupe();
      renderer.render(scene, camera);

      // Project hotspots to screen space each frame.
      if (hotspots.length > 0) {
        const camDir = new THREE.Vector3();
        camera.getWorldDirection(camDir);
        const next: ScreenHotspot[] = hotspots.map((h) => {
          hotspotVec.copy(hotspotToVector3(h.yawDeg, h.pitchDeg, 480));
          const behind = hotspotVec.clone().normalize().dot(camDir) < 0.15;
          const projected = hotspotVec.clone().project(camera);
          return {
            ...h,
            screenX: ((projected.x + 1) / 2) * width,
            screenY: ((1 - projected.y) / 2) * height,
            visible: !behind && projected.z < 1,
          };
        });
        setScreenHotspots(next);
      }
    }
    animate();

    return () => {
      stale = true;
      window.clearTimeout(timeout);
      cancelAnimationFrame(raf);
      if (clip) { clip.pause(); clip.removeAttribute('src'); clip.load(); player.current = null; }
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      renderer.domElement.removeEventListener('wheel', onWheel);
      renderer.domElement.removeEventListener('pointermove', onHover);
      renderer.domElement.removeEventListener('pointerdown', onHover);
      renderer.domElement.removeEventListener('pointerleave', onLeave);
      if (snapshotRef) snapshotRef.current = null;
      window.removeEventListener('resize', onResize);
      observer?.disconnect();
      geometry.dispose();
      material.dispose();
      material.map?.dispose();
      renderer.dispose();
      container.removeChild(renderer.domElement);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageUrl, attempt]);

  return (
    <div className="relative w-full h-full bg-base-900 overflow-hidden select-none" ref={containerRef}>
      {loading && (
        <div className="absolute inset-0 flex items-center justify-center text-ink-500 text-sm">
          Loading panorama…
        </div>
      )}
      {failed && (
        <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center text-sm">
          <p className="text-danger">The panorama could not be loaded. Check the connection and try again, or choose another camera location.</p>
          <button type="button" className="btn-secondary !py-2" onClick={() => { onRetry?.(); setAttempt((n) => n + 1); }}>Retry</button>
        </div>
      )}

      {screenHotspots.filter((h) => h.visible).map((h) => (
        <button
          key={h.id}
          onClick={() => onHotspotClick?.(h)}
          className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center gap-2 group"
          style={{ left: h.screenX, top: h.screenY }}
        >
          <span
            className={`w-8 h-8 rounded-full border-2 flex items-center justify-center backdrop-blur transition-transform group-hover:scale-110 ${
              h.hotspotType === 'navigation'
                ? 'bg-signal/90 border-signal-hover'
                : h.hotspotType === 'issue'
                  ? 'bg-danger/80 border-danger'
                  : 'bg-blueprint/80 border-blueprint-hover'
            }`}
          >
            {h.hotspotType === 'navigation' ? (
              <svg aria-hidden="true" viewBox="0 0 24 24" className="w-4 h-4 text-base-950" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M12 19V5M5 12l7-7 7 7" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            ) : (
              <span className="w-1.5 h-1.5 rounded-full bg-base-950" />
            )}
          </span>
          {h.label && (
            <span className="text-xs font-mono bg-base-950/90 text-ink-100 px-2 py-0 rounded whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity">
              {h.label}
            </span>
          )}
        </button>
      ))}

      <canvas ref={loupeCanvas} width={LOUPE_PX} height={LOUPE_PX} aria-hidden="true" data-testid="loupe"
        className="pointer-events-none absolute hidden rounded-full border-2 border-signal shadow-xl" />

      {video && !loading && !failed && (
        <button type="button" className="absolute bottom-4 left-4 btn-secondary !py-2 !px-4"
          onClick={() => { const v = player.current; if (!v) return; if (v.paused) void v.play(); else v.pause(); }}>
          {playing ? 'Pause' : 'Play'}
        </button>
      )}

      <button
        onClick={resetView}
        className="absolute bottom-4 right-4 btn-secondary !py-2 !px-4 "
        title="Reset view"
      >
        Reset view
      </button>
    </div>
  );
}
