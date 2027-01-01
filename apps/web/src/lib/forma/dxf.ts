/** Reading closed outlines from a DXF, and writing the formwork plan as a DXF (R12 entities, metres). */
import type { Design } from './design';
import { inside, polygonArea } from './geometry';
import type { Project, Pt } from './types';

export interface Outline {
  layer: string;
  points: Pt[];
  area: number;
}

/** Closed LWPOLYLINE and POLYLINE entities. Arcs (bulges) are read as straight edges and reported. */
export function readDxfOutlines(text: string): { outlines: Outline[]; curved: boolean } {
  const lines = text.split(/\r?\n/);
  const pairs: [number, string][] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([Number(lines[i].trim()), lines[i + 1].trim()]);
  const outlines: Outline[] = [];
  let curved = false, section = '';
  let cur: { type: string; layer: string; closed: boolean; points: Pt[]; x?: number } | null = null;
  let vertex: { x?: number; y?: number } | null = null;
  const finish = () => {
    if (cur && cur.points.length >= 3) {
      const a = cur.points[0], b = cur.points[cur.points.length - 1];
      const repeats = Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6;
      if (repeats) cur.points.pop();
      if ((cur.closed || repeats) && cur.points.length >= 3) outlines.push({ layer: cur.layer, points: cur.points, area: polygonArea(cur.points) });
    }
    cur = null;
  };
  const endVertex = () => {
    if (cur && vertex?.x !== undefined && vertex.y !== undefined) cur.points.push([vertex.x, vertex.y]);
    vertex = null;
  };
  for (let i = 0; i < pairs.length; i++) {
    const [code, value] = pairs[i];
    if (code === 0) {
      endVertex();
      if (value === 'SECTION') section = pairs[i + 1]?.[1] ?? '';
      if (section !== 'ENTITIES') continue;
      if (value === 'VERTEX' && cur?.type === 'POLYLINE') vertex = {};
      else {
        finish();
        if (value === 'LWPOLYLINE' || value === 'POLYLINE') cur = { type: value, layer: '0', closed: false, points: [] };
      }
      continue;
    }
    if (!cur) continue;
    if (code === 42 && Number(value) !== 0) curved = true;
    if (vertex) {
      if (code === 10) vertex.x = Number(value);
      if (code === 20) vertex.y = Number(value);
    } else if (code === 8) cur.layer = value;
    else if (code === 70) cur.closed = (Number(value) & 1) === 1;
    else if (cur.type === 'LWPOLYLINE' && code === 10) cur.x = Number(value);
    else if (cur.type === 'LWPOLYLINE' && code === 20 && cur.x !== undefined) cur.points.push([cur.x, Number(value)]);
  }
  endVertex();
  finish();
  return { outlines, curved };
}

/** The chosen outline in metres, moved to the origin, with the openings that lie inside it. */
export function toSlab(outlines: Outline[], outlineIndex: number, openingLayer: string, unit: number): { outline: Pt[]; openings: Pt[][] } {
  const main = outlines[outlineIndex];
  const x0 = Math.min(...main.points.map((p) => p[0])), y0 = Math.min(...main.points.map((p) => p[1]));
  const move = (pts: Pt[]): Pt[] => pts.map(([x, y]) => [Math.round((x - x0) * unit * 1000) / 1000, Math.round((y - y0) * unit * 1000) / 1000]);
  const openings = outlines
    .filter((o, i) => i !== outlineIndex && o.layer === openingLayer && o.area < main.area && o.points.every(([x, y]) => inside(main.points, x, y)))
    .map((o) => move(o.points));
  return { outline: move(main.points), openings };
}

/** A minimal R12 drawing: layers, lines, circles and text, all in metres. */
export function drawing(layers: [string, number][]) {
  const out: (string | number)[] = [];
  const g = (...v: (string | number)[]) => out.push(...v);
  g(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 70, layers.length);
  for (const [name, colour] of layers) g(0, 'LAYER', 2, name, 70, 0, 62, colour, 6, 'CONTINUOUS');
  g(0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES');
  const line = (layer: string, x1: number, y1: number, x2: number, y2: number) => g(0, 'LINE', 8, layer, 10, x1.toFixed(3), 20, y1.toFixed(3), 11, x2.toFixed(3), 21, y2.toFixed(3));
  return {
    line,
    poly: (layer: string, pts: Pt[]) => pts.forEach(([x, y], i) => line(layer, x, y, ...pts[(i + 1) % pts.length])),
    circle: (layer: string, x: number, y: number, r: number) => g(0, 'CIRCLE', 8, layer, 10, x.toFixed(3), 20, y.toFixed(3), 40, r),
    text: (x: number, y: number, h: number, value: string) => g(0, 'TEXT', 8, 'TEXT', 10, x.toFixed(3), 20, y.toFixed(3), 40, h, 1, value.replace(/[\r\n]+/g, ' ')),
    end: () => [...out, 0, 'ENDSEC', 0, 'EOF'].join('\n') + '\n',
  };
}

export function writeDxf(p: Project, d: Design): string {
  const { line, poly, circle, text, end } = drawing([['SLAB', 7], ['OPENING', 1], ['BEAM', 8], ['LEDGER', 9], ['JOIST', 3], ['BEARER', 5], ['PROP', 6], ['TEXT', 7]]);
  poly('SLAB', p.slab.outline);
  p.slab.openings.forEach((o) => poly('OPENING', o));
  for (const b of d.beams) {
    const xs = p.slab.outline.map((v) => v[b.beam.axis === 'x' ? 1 : 0]);
    for (const side of [-1, 1]) {
      const at = b.beam.at + (side * b.beam.width) / 2;
      if (b.beam.axis === 'x') line('BEAM', at, Math.min(...xs), at, Math.max(...xs));
      else line('BEAM', Math.min(...xs), at, Math.max(...xs), at);
    }
  }
  for (const [layer, list] of [['LEDGER', d.ledgers], ['JOIST', d.joistRuns], ['BEARER', d.bearerRuns]] as const) {
    for (const r of list) {
      if (r.dir === 'x') line(layer, r.from, r.at, r.to, r.at);
      else line(layer, r.at, r.from, r.at, r.to);
    }
  }
  for (const n of d.props) circle('PROP', n.x, n.y, 0.06);
  const y = Math.min(...p.slab.outline.map((v) => v[1]));
  const x = Math.min(...p.slab.outline.map((v) => v[0]));
  [
    `${p.name} - FORMWORK PLAN (dimensions in metres)`,
    'NOT FOR CONSTRUCTION. Draft for engineering review and approval.',
    `Joists ${d.option.joist.name} at ${d.option.joistSpacing} m; bearers ${d.option.bearer.name}; ${d.props.length} props; check result: ${d.overall}`,
  ].forEach((t, i) => text(x, y - 0.5 - i * 0.35, 0.2, t));
  return end();
}
