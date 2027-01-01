import type { Scaffold, ScaffoldDesign } from '../../../lib/forma/scaffold';

/** Face elevation to scale (m): standards, ledgers, boarded platforms, braced bays and ties. */
export function Elevation({ s, d }: { s: Scaffold; d: ScaffoldDesign }) {
  const run = d.bays * s.bay;
  const y = (z: number) => s.height - z;
  const level = (i: number) => Math.min(i * s.lift, s.height);
  const size = Math.max(run, s.height);
  const u = size / 100;
  return (
    <svg className="fm-plan" viewBox={`${-size * 0.08} ${-size * 0.04} ${run + size * 0.16} ${s.height + size * 0.1}`} role="img" aria-label={`Scaffold elevation, ${d.bays} bays, ${d.lifts} lifts`}>
      {d.braced.map((b) => Array.from({ length: d.lifts }, (_, i) => (
        <line key={`${b}-${i}`} className="fm-p-joist" x1={(b + (i % 2)) * s.bay} y1={y(level(i))} x2={(b + 1 - (i % 2)) * s.bay} y2={y(level(i + 1))} />
      )))}
      {Array.from({ length: d.lifts + 1 }, (_, i) => <line key={i} className="fm-p-ledger" x1={0} x2={run} y1={y(level(i))} y2={y(level(i))} />)}
      {Array.from({ length: d.bays + 1 }, (_, i) => <line key={i} className="fm-p-bearer" x1={i * s.bay} x2={i * s.bay} y1={y(0)} y2={y(s.height)} />)}
      {d.platformLevels.map((z, i) => <line key={i} className="fm-p-platform" x1={0} x2={run} y1={y(z)} y2={y(z)} />)}
      {d.tieLevels.flatMap((z) => d.tieColumns.map((x) => <circle key={`${z}-${x}`} className="fm-p-tie" cx={x} cy={y(z)} r={u * 0.8}><title>{`Tie at ${x.toFixed(2)} m along, ${z.toFixed(2)} m up: ${d.tieForce.toFixed(2)} kN`}</title></circle>))}
      <line className="fm-p-slab" x1={-size * 0.03} x2={run + size * 0.03} y1={y(0)} y2={y(0)} />
      <text className="fm-p-dim" x={run / 2} y={y(0) + u * 3} textAnchor="middle" fontSize={u * 1.8}>{d.bays} bays × {s.bay} m = {run.toFixed(2)} m</text>
      <text className="fm-p-dim" transform={`translate(${-size * 0.03} ${s.height / 2}) rotate(-90)`} textAnchor="middle" fontSize={u * 1.8}>{s.height} m, lift {s.lift} m</text>
    </svg>
  );
}

/** Cross-section against the wall. */
export function Section({ s, d }: { s: Scaffold; d: ScaffoldDesign }) {
  const y = (z: number) => s.height - z;
  const wall = s.width + 0.3;
  const W = wall + 0.25;
  const text = Math.max(s.height / 55, 0.12);
  return (
    <svg className="fm-plan" viewBox={`-1.5 -1.3 ${W + 3} ${s.height + 2}`} role="img" aria-label="Scaffold section">
      <rect className="fm-p-beam" x={wall} y={0} width={0.25} height={s.height} />
      {[0, s.width].map((x) => <line key={x} className="fm-p-bearer" x1={x} x2={x} y1={y(0)} y2={y(s.height)} />)}
      {Array.from({ length: d.lifts + 1 }, (_, i) => <line key={i} className="fm-p-ledger" x1={0} x2={s.width} y1={y(Math.min(i * s.lift, s.height))} y2={y(Math.min(i * s.lift, s.height))} />)}
      {d.platformLevels.map((z, i) => (
        <g key={i}>
          <line className="fm-p-platform" x1={0} x2={s.width} y1={y(z)} y2={y(z)} />
          <line className="fm-p-ledger" x1={0} x2={0} y1={y(z + 1)} y2={y(z)} />
        </g>
      ))}
      {d.tieLevels.map((z) => (
        <g key={z}>
          <line className="fm-p-tie-line" x1={s.width} x2={wall} y1={y(z)} y2={y(z)} />
          <text className="fm-p-dim" x={W + 0.15} y={y(z)} fontSize={text}>tie {z} m</text>
        </g>
      ))}
      <line className="fm-p-slab" x1={-0.6} x2={W} y1={y(0)} y2={y(0)} />
      <text className="fm-p-dim" x={s.width / 2} y={y(0) + text * 2} textAnchor="middle" fontSize={text}>{s.width} m</text>
    </svg>
  );
}
