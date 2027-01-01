import { pressureAt, type Wall, type WallDesign } from '../../../lib/forma/wall';

/** Section through the form with the pressure diagram; heights in metres from the base. */
export function WallSection({ w, d }: { w: Wall; d: WallDesign }) {
  const t = w.kind === 'column' ? w.side : 0.3;
  const single = w.kind === 'single';
  const H = w.formHeight;
  const base = single ? w.hardware.frameBase : w.wind.propHeight / Math.tan((w.wind.propAngle * Math.PI) / 180);
  const press = 1.2;
  const left = -press - 1;
  const width = t + base + 0.6 - left;
  const levels = w.facing === 'girder' || !single ? w.layout.walerHeights : [];
  const steps = Array.from({ length: 41 }, (_, i) => (w.pourHeight * i) / 40);
  const y = (z: number) => H - z;
  const k = press / Math.max(d.max, 1);
  return (
    <svg className="fm-elevation" viewBox={`${left} -0.35 ${width} ${H + 0.75}`} role="img" aria-label={`Section: ${H} m form with a ${d.max.toFixed(1)} kN/m² design pressure`}>
      <g strokeWidth={0.015} fill="none" stroke="currentColor">
        <line x1={left} x2={left + width} y1={y(0)} y2={y(0)} />
        <rect x={0} y={y(w.pourHeight)} width={t} height={w.pourHeight} fill="currentColor" fillOpacity={0.12} />
        {(single ? [t] : [-0.04, t]).map((x) => <rect key={x} x={x} y={0} width={0.04} height={H} className="fm-w-face" />)}
        {single && <rect x={-0.15} y={0} width={0.15} height={H} strokeDasharray="0.08 0.05" />}
        {levels.map((z) => (
          <g key={z} className="fm-w-waler">
            <rect x={t + 0.04} y={y(z) - 0.06} width={0.1} height={0.12} />
            {!single && <><rect x={-0.14} y={y(z) - 0.06} width={0.1} height={0.12} /><line x1={-0.22} x2={t + 0.22} y1={y(z)} y2={y(z)} /></>}
          </g>
        ))}
        {single ? (
          <g className="fm-w-prop" strokeWidth={0.03}>
            <path d={`M${t + 0.15} ${y(0)} L${t + 0.15} ${y(H - 0.2)} L${t + w.hardware.frameBase} ${y(0)} Z`} />
            <line x1={t + 0.15} y1={y(0)} x2={t - 0.6} y2={y(0) + 0.35} strokeDasharray="0.1 0.05" />
          </g>
        ) : (
          <line x1={t + 0.15} y1={y(w.wind.propHeight)} x2={t + 0.15 + base} y2={y(0)} className="fm-w-prop" strokeWidth={0.03} />
        )}
        <path className="fm-w-pressure" d={`M${-0.5} ${y(0)} ${steps.map((z) => `L${-0.5 - pressureAt(w, z) * k} ${y(z)}`).join(' ')} L${-0.5} ${y(w.pourHeight)} Z`} fillOpacity={0.15} />
      </g>
      <g fill="currentColor" fontSize={0.14}>
        <text x={left + 0.1} y={y(0) + 0.25}>{d.max.toFixed(1)} kN/m²</text>
        <text x={0} y={-0.12}>{H} m</text>
        {levels.map((z) => <text key={z} x={t + 0.2} y={y(z) - 0.09}>{z} m</text>)}
      </g>
    </svg>
  );
}
