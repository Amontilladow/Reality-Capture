import type { Design } from '../../../lib/forma/design';
import { bounds } from '../../../lib/forma/geometry';
import type { Project, Pt } from '../../../lib/forma/types';

export interface Layers {
  joists: boolean;
  bearers: boolean;
  ledgers: boolean;
  loads: boolean;
}

const path = (p: Pt[]) => `M${p.map(([x, y]) => `${x},${-y}`).join('L')}Z`;

/** Plan to scale, in metres. Used on screen and on the drawing sheet. */
export function PlanView({ project, design, layers }: { project: Project; design: Design; layers: Layers }) {
  const { slab } = project;
  const b = bounds(slab.outline);
  const size = Math.max(b.x1 - b.x0, b.y1 - b.y0);
  const pad = size * 0.07;
  const u = size / 100;
  const xs = [...new Set(design.props.filter((p) => !p.extra).map((p) => p.x))].sort((a, z) => a - z);
  const ys = [...new Set(design.props.filter((p) => !p.extra).map((p) => p.y))].sort((a, z) => a - z);
  const line = (r: { dir: 'x' | 'y'; at: number; from: number; to: number }, key: number, cls: string) =>
    r.dir === 'x' ? <line key={key} className={cls} x1={r.from} x2={r.to} y1={-r.at} y2={-r.at} /> : <line key={key} className={cls} y1={-r.from} y2={-r.to} x1={r.at} x2={r.at} />;
  return (
    <svg className="fm-plan" viewBox={`${b.x0 - pad} ${-b.y1 - pad} ${b.x1 - b.x0 + 2 * pad} ${b.y1 - b.y0 + 2 * pad}`} role="img" aria-label={`Formwork plan with ${design.props.length} props`}>
      <path className="fm-p-slab" d={path(slab.outline)} />
      {slab.openings.map((o, i) => <path key={i} className="fm-p-opening" d={path(o)} />)}
      {slab.beams.map((beam, i) =>
        beam.axis === 'x'
          ? <rect key={i} className="fm-p-beam" x={beam.at - beam.width / 2} width={beam.width} y={-b.y1} height={b.y1 - b.y0} />
          : <rect key={i} className="fm-p-beam" y={-beam.at - beam.width / 2} height={beam.width} x={b.x0} width={b.x1 - b.x0} />)}
      {layers.ledgers && design.ledgers.map((r, i) => line(r, i, 'fm-p-ledger'))}
      {layers.joists && design.joistRuns.map((r, i) => line(r, i, 'fm-p-joist'))}
      {layers.bearers && design.bearerRuns.map((r, i) => line(r, i, 'fm-p-bearer'))}
      {design.props.map((p, i) => (
        <circle key={i} className={p.load > design.capacity ? 'fm-p-prop fm-p-over' : 'fm-p-prop'} cx={p.x} cy={-p.y} r={u * 0.7}>
          <title>{`Prop at (${p.x.toFixed(2)}, ${p.y.toFixed(2)}): ${p.load.toFixed(1)} kN of ${design.capacity.toFixed(1)} kN`}</title>
        </circle>
      ))}
      {layers.loads && design.props.map((p, i) => <text key={i} className="fm-p-text" x={p.x + u} y={-p.y - u * 0.6} fontSize={u * 1.4}>{p.load.toFixed(0)}</text>)}
      {xs.slice(1).map((x, i) => <text key={x} className="fm-p-dim" x={(x + xs[i]) / 2} y={-b.y1 - pad / 3} fontSize={u * 1.6} textAnchor="middle">{(x - xs[i]).toFixed(2)}</text>)}
      {ys.slice(1).map((y, i) => <text key={y} className="fm-p-dim" transform={`translate(${b.x0 - pad / 3} ${-(y + ys[i]) / 2}) rotate(-90)`} fontSize={u * 1.6} textAnchor="middle">{(y - ys[i]).toFixed(2)}</text>)}
    </svg>
  );
}

/** One typical bay in section: build-up heights from the base to the slab soffit. */
export function SectionView({ project, design }: { project: Project; design: Design }) {
  const H = project.soffitHeight, t = project.slab.thickness;
  const j = design.option.joist.h / 1000, bm = design.option.bearer.h / 1000, ply = project.plywood.thickness / 1000;
  const span = design.option.bearerDir === 'y' ? design.option.maxX : design.option.maxY;
  const props = [0.4, 0.4 + span, 0.4 + 2 * span];
  const W = 0.8 + 2 * span;
  const top = H + t;
  const y = (h: number) => top - h;
  const levels: number[] = [];
  for (let z = design.jackEach + 0.08; z < design.height; z += project.lift) levels.push(z);
  const label = (h: number, text: string) => <text className="fm-p-dim" x={W + 0.1} y={y(h)} fontSize={0.11}>{text}</text>;
  return (
    <svg className="fm-plan" viewBox={`-0.2 -0.2 ${W + 2.2} ${top + 0.4}`} role="img" aria-label="Typical section">
      <rect className="fm-p-slab" x={0} y={0} width={W} height={t} />
      <rect className="fm-p-joist-fill" x={0} y={y(H)} width={W} height={ply} />
      <rect className="fm-p-joist-fill" x={0} y={y(H - ply)} width={W} height={j} />
      {props.map((x) => (
        <g key={x}>
          <rect className="fm-p-beam" x={x - design.option.bearer.b / 2000} y={y(design.height + bm)} width={design.option.bearer.b / 1000} height={bm} />
          <line className="fm-p-bearer" x1={x} x2={x} y1={y(0)} y2={y(design.height)} />
        </g>
      ))}
      {levels.map((z) => <line key={z} className="fm-p-ledger" x1={props[0]} x2={props[2]} y1={y(z)} y2={y(z)} />)}
      <line className="fm-p-slab" x1={0} x2={W} y1={y(0)} y2={y(0)} />
      {label(top - 0.08, `slab ${(t * 1000).toFixed(0)} mm`)}
      {label(H - 0.12, `ply ${project.plywood.thickness} + joist ${design.option.joist.h} + bearer ${design.option.bearer.h} mm`)}
      {label(H / 2, `standards ${design.pieces.join(' + ')} m`)}
      {label(0.05, `jacks ${(design.jackEach * 1000).toFixed(0)} mm; soffit at ${H.toFixed(2)} m`)}
    </svg>
  );
}
