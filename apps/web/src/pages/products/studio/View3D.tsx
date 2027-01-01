import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Design } from '../../../lib/forma/design';
import { bounds } from '../../../lib/forma/geometry';
import type { Project } from '../../../lib/forma/types';
import { useThemeColors } from '../../../lib/hooks/use-theme-colors';

/** Falsework in 3D: props, ledgers, bearers, joists and the slab above. Drag to turn, scroll to zoom. */
export default function View3D({ project, design }: { project: Project; design: Design }) {
  const host = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const theme = useThemeColors();
  useEffect(() => {
    const el = host.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setFailed(true);
      return;
    }
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(el.clientWidth, el.clientHeight);
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, el.clientWidth / Math.max(el.clientHeight, 1), 0.1, 2000);
    const b = bounds(project.slab.outline);
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
    const size = Math.max(b.x1 - b.x0, b.y1 - b.y0, project.soffitHeight);
    camera.position.set(size * 0.95, size * 0.85, size * 1.15);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, project.soffitHeight / 2, 0);
    controls.update();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 2.2));

    // Plan (x, y) and height h map to three's (x, h, -y).
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const materials: THREE.Material[] = [];
    const boxes = (color: string, list: [number, number, number, number, number, number][], opacity = 1) => {
      const material = new THREE.MeshLambertMaterial({ color, transparent: opacity < 1, opacity });
      materials.push(material);
      const mesh = new THREE.InstancedMesh(geometry, material, list.length);
      const m = new THREE.Matrix4();
      list.forEach(([x, y, h, sx, sy, sh], i) => {
        m.makeScale(sx, sh, sy).setPosition(x - cx, h, -(y - cy));
        mesh.setMatrixAt(i, m);
      });
      scene.add(mesh);
    };
    const H = design.height;
    const bm = design.option.bearer.h / 1000, j = design.option.joist.h / 1000;
    boxes(theme['ink-300'], design.props.map((p) => [p.x, p.y, H / 2, 0.05, 0.05, H]));
    const along = (list: Design['ledgers'], h: number, w: number, d: number) =>
      list.map((r): [number, number, number, number, number, number] => {
        const mid = (r.from + r.to) / 2, len = r.to - r.from;
        return r.dir === 'x' ? [mid, r.at, h, len, w, d] : [r.at, mid, h, w, len, d];
      });
    const ledgerLevels: number[] = [];
    for (let z = design.jackEach + 0.08; z < H; z += project.lift) ledgerLevels.push(z);
    boxes(theme['ink-500'], ledgerLevels.flatMap((z) => along(design.ledgers, z, 0.04, 0.04)));
    boxes(theme.blueprint, along(design.bearerRuns, H + bm / 2, design.option.bearer.b / 1000, bm));
    boxes(theme['ink-500'], along(design.joistRuns, H + bm + j / 2, design.option.joist.b / 1000, j));

    const shape = new THREE.Shape(project.slab.outline.map(([x, y]) => new THREE.Vector2(x - cx, y - cy)));
    for (const o of project.slab.openings) shape.holes.push(new THREE.Path(o.map(([x, y]) => new THREE.Vector2(x - cx, y - cy))));
    const slab = new THREE.ExtrudeGeometry(shape, { depth: project.slab.thickness, bevelEnabled: false });
    const slabMaterial = new THREE.MeshLambertMaterial({ color: theme['ink-100'], transparent: true, opacity: 0.18 });
    const mesh = new THREE.Mesh(slab, slabMaterial);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = project.soffitHeight;
    scene.add(mesh);
    const grid = new THREE.GridHelper(Math.ceil(size * 1.4), Math.ceil(size * 1.4), theme['base-600'], theme['base-500']);
    scene.add(grid);

    let frame = 0;
    const draw = () => {
      renderer.render(scene, camera);
      frame = requestAnimationFrame(draw);
    };
    draw();
    const resize = new ResizeObserver(() => {
      renderer.setSize(el.clientWidth, el.clientHeight);
      camera.aspect = el.clientWidth / Math.max(el.clientHeight, 1);
      camera.updateProjectionMatrix();
    });
    resize.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      controls.dispose();
      geometry.dispose();
      slab.dispose();
      [...materials, slabMaterial].forEach((m) => m.dispose());
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [project, design, theme]);
  if (failed) return <p className="text-ink-500 text-sm">3D view needs WebGL, which this browser does not offer.</p>;
  return <div ref={host} className="fm-3d" role="img" aria-label="3D view of the falsework" />;
}
