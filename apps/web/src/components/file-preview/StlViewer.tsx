import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { useFileBytes } from './useFileBytes';
import { PreviewMessage } from './PreviewMessage';

// A small orbit viewer for STL models (3D-printed mock-ups, fabricated
// parts, scanned components). Full BIM/IFC models keep their own viewer.
export default function StlViewer({ url }: { url: string }) {
  const state = useFileBytes(url);
  const mountRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (state.status !== 'ready' || !mountRef.current) return;
    const mount = mountRef.current;
    let geometry: THREE.BufferGeometry;
    try {
      geometry = new STLLoader().parse(state.data);
    } catch {
      setError('This 3D model could not be read.');
      return;
    }
    geometry.computeVertexNormals();
    geometry.center();
    geometry.computeBoundingSphere();
    const radius = geometry.boundingSphere?.radius || 1;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x14181f);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x334155, 1.4));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(1, 2, 1.5);
    scene.add(sun);

    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x9fb4cc, metalness: 0.1, roughness: 0.6, side: THREE.DoubleSide }));
    mesh.rotation.x = -Math.PI / 2; // STL files are usually Z-up
    scene.add(mesh);

    const width = mount.clientWidth || 800;
    const height = mount.clientHeight || 500;
    const camera = new THREE.PerspectiveCamera(45, width / height, radius / 100, radius * 100);
    camera.position.set(radius * 1.6, radius * 1.2, radius * 1.6);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    mount.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    let frame = 0;
    const tick = () => {
      controls.update();
      renderer.render(scene, camera);
      frame = requestAnimationFrame(tick);
    };
    tick();

    const resize = new ResizeObserver(() => {
      const w = mount.clientWidth;
      const h = mount.clientHeight;
      if (!w || !h) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resize.observe(mount);

    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      controls.dispose();
      geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [state]);

  if (state.status === 'loading') return <PreviewMessage>Loading…</PreviewMessage>;
  if (state.status === 'error') return <PreviewMessage tone="error">{state.message}</PreviewMessage>;
  if (error) return <PreviewMessage tone="error">{error}</PreviewMessage>;
  return (
    <div className="space-y-2">
      <div ref={mountRef} className="w-full h-[58dvh] rounded-lg overflow-hidden" />
      <p className="text-xs text-ink-500">Drag to rotate, scroll or pinch to zoom, right-drag to pan.</p>
    </div>
  );
}
