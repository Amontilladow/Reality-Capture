import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

// A small orbit viewer for STL models (3D-printed mock-ups, fabricated
// parts, scanned components). Full BIM/IFC models keep their own viewer.
export default function StlPreview({ bytes }: { bytes: ArrayBuffer }) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    let geometry: THREE.BufferGeometry;
    try {
      geometry = new STLLoader().parse(bytes);
    } catch {
      setError(true);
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

    const material = new THREE.MeshStandardMaterial({ color: 0x9fb4cc, metalness: 0.1, roughness: 0.6, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.rotation.x = -Math.PI / 2; // STL files are usually Z-up
    scene.add(mesh);

    const width = mount.clientWidth || 800;
    const height = mount.clientHeight || 500;
    const camera = new THREE.PerspectiveCamera(45, width / height, radius / 100, radius * 100);
    camera.position.set(radius * 1.6, radius * 1.2, radius * 1.6);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      // No WebGL (old device, or disabled): fall back to the download.
      geometry.dispose();
      material.dispose();
      setError(true);
      return;
    }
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
      material.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [bytes]);

  if (error) {
    return (
      <div className="h-full grid place-items-center p-8 text-center text-sm text-ink-300">
        This 3D model could not be shown here. Download it to open it on your device.
      </div>
    );
  }
  return (
    <div className="h-full flex flex-col">
      <div ref={mountRef} className="flex-1 min-h-0 w-full overflow-hidden" />
      <p className="px-4 py-2 text-xs text-ink-500 shrink-0">Drag to rotate, scroll or pinch to zoom, right-drag to pan.</p>
    </div>
  );
}
