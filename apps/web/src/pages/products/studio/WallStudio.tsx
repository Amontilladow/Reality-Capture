import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { saveBlob } from '../../../lib/api/blob';
import { designWall, DIN_CLASSES, newWall, unitWeightCoefficient, wallDxf, wallQuantities, wallXlsx, type Section, type Wall, type WallDesign } from '../../../lib/forma/wall';
import { FORMA_ART, useFormaFavicon } from '../brand';
import { ChecksTable, Summary } from './ChecksTable';
import { applyStandard, wallStandards, type Std } from '../../../lib/forma/standards';
import { DocPanel, Missing, StandardsTable, type Block } from './Doc';
import { sourceLine, useDocTables, useUserName } from './docHooks';
import { Confirm, Group, Legend, List, Num, StdNum } from './Inputs';
import { Sheets } from './Sheets';
import { WallSection } from './WallView';

const STORE = 'forma.wall.v1';
const TABS = ['Section', 'Checks', 'Quantities'] as const;
const KINDS = { double: 'Double-sided wall', single: 'Single-sided wall', column: 'Column' } as const;

/** A saved file is accepted only if every block the engine reads is there. */
function parse(text: string): Wall {
  const w = JSON.parse(text) as Wall;
  if (!(w && typeof w.name === 'string' && w.kind in KINDS && w.pressure && w.materials?.plywood && w.materials.girder && w.materials.waler && w.materials.bearing && typeof w.pressure.cc === 'number' && typeof w.wind?.minTopLoad === 'number' && Array.isArray(w.layout?.walerHeights) && w.hardware && w.wind)) {
    throw new Error('This file is not a FORMA wall or column.');
  }
  // Files saved before a rating was added take its default.
  const base = newWall(w.kind);
  return { ...w, pressure: { ...base.pressure, ...w.pressure }, hardware: { ...base.hardware, ...w.hardware }, wind: { ...base.wind, ...w.wind } };
}

function stored(): Wall {
  try {
    return parse(localStorage.getItem(STORE) ?? '');
  } catch {
    return newWall();
  }
}

type Blocks = 'pressure' | 'materials' | 'hardware' | 'wind';

export default function WallStudio() {
  useFormaFavicon();
  const [w, setW] = useState<Wall>(stored);
  const [tab, setTab] = useState<(typeof TABS)[number]>('Section');
  const [report, setReport] = useState(false);
  const [message, setMessage] = useState('');
  const [version, setVersion] = useState(0);
  const result = useMemo(() => designWall(w), [w]);
  const d = 'errors' in result ? null : (result as WallDesign);

  useEffect(() => {
    try {
      localStorage.setItem(STORE, JSON.stringify(w));
    } catch {
      // Private mode: kept for this visit only; Save file still works.
    }
  }, [w]);

  const change = (next: Partial<Wall>) => setW((v) => ({ ...v, ...next }));
  const layout = (next: Partial<Wall['layout']>) => setW((v) => ({ ...v, layout: { ...v.layout, ...next } }));
  /** Any changed figure in a block has to be confirmed again. */
  const block = <K extends Blocks>(key: K, next: Partial<Wall[K]>) => setW((v) => ({ ...v, [key]: { ...v[key], confirmed: false, ...next } }));
  const confirm = (key: Blocks) => (c: { confirmed: boolean; source: string }) => setW((v) => ({ ...v, [key]: { ...v[key], ...c } }));
  const replace = (next: Wall) => {
    setW(next);
    setVersion((v) => v + 1);
  };
  /** A new element type takes its own geometry and layout; entered data stays but must be confirmed again. */
  const kind = (next: Wall['kind']) => {
    const base = newWall(next);
    replace({
      ...w, kind: next, name: w.name === newWall(w.kind).name ? base.name : w.name, length: base.length, side: base.side, layout: base.layout,
      pressure: { ...w.pressure, rate: base.pressure.rate, confirmed: false }, materials: { ...w.materials, confirmed: false },
      hardware: { ...w.hardware, confirmed: false }, wind: { ...w.wind, confirmed: false },
    });
  };
  const file = (name: string, data: BlobPart, type: string) => saveBlob(new Blob([data], { type }), `${w.name.replace(/[^A-Za-z0-9]+/g, '_') || 'wall'}${name}`, 60_000);

  async function open(f: File) {
    try {
      replace(parse(await f.text()));
      setMessage('');
    } catch {
      setMessage('This file is not a FORMA wall or column.');
    }
  }

  const { pressure: p, materials: m, hardware: h, wind, layout: l } = w;
  const single = w.kind === 'single', column = w.kind === 'column', girder = w.facing === 'girder';
  const section = (key: 'plywood' | 'girder' | 'waler', title: string, per = '') => {
    const s = m[key];
    const set = (next: Partial<Section>) => block('materials', { [key]: { ...s, ...next } } as Partial<Wall['materials']>);
    return (
      <>
        <label className="fm-field fm-wide"><span>{title}</span><input value={s.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <Num label={`M (kNm${per})`} preset={pre(m.confirmed, base.materials[key].M)} value={s.M} onChange={(v) => set({ M: v })} />
        <Num label={`V (kN${per})`} preset={pre(m.confirmed, base.materials[key].Q)} value={s.Q} onChange={(v) => set({ Q: v })} />
        <Num label={`EI (kNm²${per})`} preset={pre(m.confirmed, base.materials[key].EI)} value={s.EI} onChange={(v) => set({ EI: v })} />
      </>
    );
  };
  const me = useUserName();
  const docTables = useDocTables();
  const standards = wallStandards(w);
  const std = (key: string, step?: number) => {
    const s = standards.find((x) => x.key === key)!;
    return <StdNum std={s} edits={w.edits} step={step} onChange={(x: Std, v) => setW((data) => applyStandard(data, x, v, me))} />;
  };
  const base = newWall(w.kind);
  const pre = (confirmed: boolean, v: number) => (confirmed ? undefined : v);
  const boq = d ? wallQuantities(w, d) : [];
  const checks = d && <ChecksTable checks={d.checks} />;
  const quantities = (
    <div className="fm-scroll"><table className="fm-table"><thead><tr><th>Item</th><th>Size</th><th>Quantity</th></tr></thead><tbody>
      {boq.map((b, i) => <tr key={i}><td>{b.item}</td><td>{b.size}</td><td className="fm-mono">{b.quantity} {b.unit}</td></tr>)}
    </tbody></table></div>
  );
  const headline = d && (single
    ? `anchor ${d.anchorForce.toFixed(0)} of ${h.anchor} kN · rear foot ${d.rearReaction.toFixed(0)} kN`
    : `${d.tieLoad > 0 ? `tie ${d.tieLoad.toFixed(1)} of ${h.tie} kN · ` : ''}prop ${d.propForce.toFixed(1)} of ${h.prop} kN`);

  return (
    <div className="fm fm-page fm-studio">
      <div className="fm-toolbar">
        <Link to="/projects/products/forma" aria-label="FORMA overview"><img src={FORMA_ART.horizontalDark} alt="FORMA by M4OS" /></Link>
        <Link to="/projects/products/forma/design" className="fm-btn">Slab formwork</Link>
        <Link to="/projects/products/forma/scaffold" className="fm-btn">Access scaffold</Link>
        <input className="fm-name" aria-label="Element name" value={w.name} onChange={(e) => change({ name: e.target.value })} />
        <button type="button" className="fm-btn" onClick={() => replace({ ...newWall(w.kind), doc: w.doc })}>New</button>
        <label className="fm-btn relative overflow-hidden">Open file<input type="file" accept=".json" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void open(f); e.target.value = ''; }} /></label>
        <button type="button" className="fm-btn" onClick={() => file('.wall.json', JSON.stringify(w, null, 2), 'application/json')}>Save file</button>
        <button type="button" className="fm-btn" disabled={!d} onClick={() => d && file('_section.dxf', wallDxf(w, d), 'application/dxf')}>DXF</button>
        <button type="button" className="fm-btn" disabled={!d} onClick={() => d && wallXlsx(w, d, docTables(w.doc, standards, w.edits)).then((b) => file('.xlsx', b, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), () => setMessage('The Excel file could not be created.'))}>Excel</button>
        <button type="button" className="fm-btn fm-btn-primary" disabled={!d} onClick={() => setReport(true)}>Drawing and report</button>
      </div>
      {message && <p className="fm-notice text-sm mb-4" role="alert">{message}</p>}

      <div className="fm-work">
        <aside className="fm-card fm-inputs" aria-label="Inputs" key={version}>
          <Legend />
          <Missing onDoc={(doc) => change({ doc })} doc={w.doc} blocks={[['Concrete pressure data', p, confirm('pressure')], ...(girder ? [['Plywood, girder and waler data', m, confirm('materials')] as Block] : []), ['Supplier ratings', h, confirm('hardware')], ...(single ? [] : [['Wind data', wind, confirm('wind')] as Block])]} />
          <DocPanel doc={w.doc} onChange={(doc) => change({ doc })} />
          <Group title="Element" open>
            <label className="fm-field fm-wide"><span>Type</span>
              <select value={w.kind} onChange={(e) => kind(e.target.value as Wall['kind'])}>
                {Object.entries(KINDS).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
              </select>
            </label>
            <label className="fm-field fm-wide"><span>Formwork</span>
              <select value={w.facing} onChange={(e) => change({ facing: e.target.value as Wall['facing'] })}>
                <option value="girder">Plywood, girders and walers</option>
                <option value="panel">Supplier panel system</option>
              </select>
            </label>
            <Num label="Pour height (m)" value={w.pourHeight} step={0.1} onChange={(v) => change({ pourHeight: v })} />
            <Num label="Form height (m)" value={w.formHeight} step={0.1} onChange={(v) => change({ formHeight: v })} />
            <Num label={column ? 'Longer side (m)' : 'Pour length (m)'} value={w.length} step={0.1} onChange={(v) => change({ length: v })} />
            {column && <Num label="Shorter side (m)" value={w.side} step={0.05} onChange={(v) => change({ side: v })} />}
          </Group>
          <Group title="Concrete pressure" open>
            <label className="fm-field fm-wide"><span>Method</span>
              <select value={p.method} onChange={(e) => block('pressure', { method: e.target.value as Wall['pressure']['method'] })}>
                <option value="ciria">CIRIA Report 108</option>
                <option value="din">DIN 18218</option>
                <option value="aci">ACI 347</option>
                <option value="liquid">Full liquid head</option>
                <option value="given">Value given by the engineer</option>
              </select>
            </label>
            {p.method !== 'liquid' && <>
              <Num label="Rate of rise (m/h)" value={p.rate} step={0.1} onChange={(v) => block('pressure', { rate: v })} />
              <Num label="Concrete temperature (°C)" value={p.temperature} step={1} onChange={(v) => block('pressure', { temperature: v })} />
              {(p.method === 'ciria' || p.method === 'given') && std('pressure.c2', 0.15)}
              {p.method === 'aci' && std('pressure.cc', 0.2)}
              {(p.method === 'din' || p.method === 'given') && <>
                <label className="fm-field"><span>Consistency class</span>
                  <select value={p.consistency} onChange={(e) => block('pressure', { consistency: e.target.value as Wall['pressure']['consistency'] })}>
                    {Object.keys(DIN_CLASSES).map((c) => <option key={c}>{c}</option>)}
                  </select>
                </label>
                <Num label="End of setting (h)" value={p.setting} step={1} onChange={(v) => block('pressure', { setting: v })} />
                <Num label="Setting reference temperature (°C)" value={p.refTemperature} step={1} onChange={(v) => block('pressure', { refTemperature: v })} />
                <Num label="Vibrator immersion (m, 0 if shallow)" value={p.immersion} step={0.1} onChange={(v) => block('pressure', { immersion: v })} />
                <label className="fm-field fm-wide"><span>Warm concrete</span>
                  <select value={p.warmCredit ? 'yes' : 'no'} onChange={(e) => block('pressure', { warmCredit: e.target.value === 'yes' })}>
                    <option value="no">No reduction</option>
                    <option value="yes">Reduce: heat is kept in until setting</option>
                  </select>
                </label>
              </>}
            </>}
            {p.method === 'given' && <Num label="Design pressure (kN/m²)" value={p.given} step={5} onChange={(v) => block('pressure', { given: v })} />}
            {std('pressure.density', 0.5)}
            {p.method === 'aci' && <p className="text-sm fm-muted fm-wide">Unit weight coefficient Cw {unitWeightCoefficient(p.density).toFixed(2)}.</p>}
            {d && <p className="text-sm fm-muted fm-wide">Design pressure {d.max.toFixed(1)} kN/m², reached {d.depth.toFixed(2)} m below the top of the pour.</p>}
            <Confirm value={p} onChange={confirm('pressure')} />
          </Group>
          <Group title="Layout" open>
            {girder && <Num label="Girder spacing (m)" value={l.girderSpacing} onChange={(v) => layout({ girderSpacing: v })} />}
            {(girder || !single) && <List label={`${girder ? 'Waler' : 'Tie'} levels from base (m)`} value={l.walerHeights} onChange={(v) => layout({ walerHeights: v })} />}
            <Num label={column ? 'Between corner ties (m)' : 'Tie spacing (m)'} value={l.tieSpacing} step={0.1} onChange={(v) => layout({ tieSpacing: v })} />
          </Group>
          {girder && <Group title="Plywood, girders, walers">
            {section('plywood', 'Plywood (per metre width)', '/m')}
            {section('girder', 'Girder')}
            {section('waler', 'Waler')}
            <Num label="Girder flange width (mm)" preset={pre(m.confirmed, base.materials.bearing.girderWidth)} value={m.bearing.girderWidth} step={5} onChange={(v) => block('materials', { bearing: { ...m.bearing, girderWidth: v } })} />
            <Num label="Waler contact width (mm)" preset={pre(m.confirmed, base.materials.bearing.walerContact)} value={m.bearing.walerContact} step={5} onChange={(v) => block('materials', { bearing: { ...m.bearing, walerContact: v } })} />
            <Num label="Allowable crushing (N/mm²)" preset={pre(m.confirmed, base.materials.bearing.allowable)} value={m.bearing.allowable} step={0.1} onChange={(v) => block('materials', { bearing: { ...m.bearing, allowable: v } })} />
            {std('materials.deflRatio', 10)}
            <Confirm value={m} onChange={confirm('materials')} />
          </Group>}
          <Group title="Ratings">
            {!girder && <Num label="Panel rated pressure (kN/m²)" preset={pre(h.confirmed, base.hardware.panelPressure)} value={h.panelPressure} step={5} onChange={(v) => block('hardware', { panelPressure: v })} />}
            {single ? <>
              {girder && <Num label="Frame rated pressure (kN/m²)" preset={pre(h.confirmed, base.hardware.panelPressure)} value={h.panelPressure} step={5} onChange={(v) => block('hardware', { panelPressure: v })} />}
              <Num label="Anchor tie rating (kN)" preset={pre(h.confirmed, base.hardware.anchor)} value={h.anchor} step={5} onChange={(v) => block('hardware', { anchor: v })} />
              <Num label="Anchor angle to base (°)" value={h.anchorAngle} step={5} onChange={(v) => block('hardware', { anchorAngle: v })} />
              <Num label="Frame base, anchor to rear foot (m)" value={h.frameBase} step={0.1} onChange={(v) => block('hardware', { frameBase: v })} />
              <Num label="Frame spacing (m)" value={h.frameSpacing} step={0.05} onChange={(v) => block('hardware', { frameSpacing: v })} />
              <Num label="Slab allowable at rear foot (kN)" value={h.slabReaction} step={5} onChange={(v) => block('hardware', { slabReaction: v })} />
              <Num label="Anchors per frame" value={h.anchorsPerFrame} step={1} onChange={(v) => block('hardware', { anchorsPerFrame: v })} />
              <Num label="Supplier's anchor force, each (kN, 0 if none)" value={h.reportedAnchor} step={1} onChange={(v) => block('hardware', { reportedAnchor: v })} />
              <Num label="Supplier's rear foot reaction (kN, 0 if none)" value={h.reportedRear} step={1} onChange={(v) => block('hardware', { reportedRear: v })} />
            </> : <>
              <Num label="Tie rod rating (kN)" preset={pre(h.confirmed, base.hardware.tie)} value={h.tie} step={5} onChange={(v) => block('hardware', { tie: v })} />
              <Num label="Push-pull prop rating (kN)" preset={pre(h.confirmed, base.hardware.prop)} value={h.prop} step={1} onChange={(v) => block('hardware', { prop: v })} />
            </>}
            <Confirm value={h} onChange={confirm('hardware')} />
          </Group>
          {!single && <Group title="Wind and props">
            <Num label="Wind speed (m/s)" value={wind.speed} step={1} onChange={(v) => block('wind', { speed: v })} />
            {std('wind.forceCoeff', 0.1)}
            {std('wind.minTopLoad', 0.1)}
            {std('wind.minPressure', 0.01)}
            <Num label="Prop head height (m)" value={wind.propHeight} step={0.1} onChange={(v) => block('wind', { propHeight: v })} />
            <Num label="Prop angle to base (°)" value={wind.propAngle} step={5} onChange={(v) => block('wind', { propAngle: v })} />
            {!column && <Num label="Prop spacing (m)" value={wind.propSpacing} step={0.1} onChange={(v) => block('wind', { propSpacing: v })} />}
            <Confirm value={wind} onChange={confirm('wind')} />
          </Group>}
        </aside>

        <main className="fm-card fm-results">
          {!d ? (
            <div role="alert">
              <h2 className="text-base font-bold mb-2">Cannot design yet</h2>
              {'errors' in result && result.errors.map((e) => <p key={e} className="text-sm">{e}</p>)}
            </div>
          ) : (
            <>
              <div className="fm-summary" role="status">
                <Summary overall={d.overall} checks={d.checks} />
                <span className="fm-mono text-sm">{d.max.toFixed(1)} kN/m² · {headline}</span>
              </div>
              <div className="fm-tabs">{TABS.map((t) => <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}>{t}</button>)}</div>
              {tab === 'Section' && <WallSection w={w} d={d} />}
              {tab === 'Checks' && checks}
              {tab === 'Quantities' && quantities}
              <p className="fm-notice text-sm mt-4">Draft only. FORMA does not approve or release formwork: a qualified engineer must check and sign before construction or pouring.</p>
            </>
          )}
        </main>
      </div>
      {report && d && (
        <Sheets doc={w.doc} name={w.name} result={d.overall} onClose={() => setReport(false)} sheets={[
          { title: `${KINDS[w.kind]}: section`, body: <WallSection w={w} d={d} /> },
          { title: 'Calculation report', body: <>
            <h3>Design basis</h3>
            <table><tbody>
              <tr><th>Element</th><td>{KINDS[w.kind]}, {column ? `${w.length} × ${w.side} m` : `${w.length} m long`}, pour {w.pourHeight} m in a {w.formHeight} m form</td></tr>
              <tr><th>Pressure</th><td>{d.max.toFixed(1)} kN/m² from {d.depth.toFixed(2)} m below the top ({p.method === 'ciria' ? `CIRIA 108: ${p.rate} m/h, ${p.temperature} °C, C2 ${p.c2}` : p.method === 'din' ? `DIN 18218: ${p.consistency}, ${p.rate} m/h, setting ${p.setting} h at ${p.refTemperature} °C, concrete ${p.temperature} °C${p.warmCredit ? ', warm reduction taken' : ''}` : p.method === 'aci' ? `ACI 347: ${p.rate} m/h, ${p.temperature} °C, Cc ${p.cc}, Cw ${unitWeightCoefficient(p.density).toFixed(2)}` : p.method === 'liquid' ? 'full liquid head' : 'value given by the engineer'}); {d.thrust.toFixed(1)} kN per metre of face</td></tr>
              {girder && <tr><th>Layout</th><td>Girders at {l.girderSpacing} m; walers at {l.walerHeights.join(', ')} m carrying {d.walerLoads.map((v) => v.toFixed(1)).join(', ')} kN/m</td></tr>}
              {!girder && !single && <tr><th>Layout</th><td>Ties at {l.walerHeights.join(', ')} m, {column ? 'at the corners' : `${l.tieSpacing} m apart`}</td></tr>}
              {([['Pressure data', p], ...(girder ? [['Materials', m]] as const : []), ['Ratings', h], ...(single ? [] : [['Wind', wind]] as const)] as const).map(([label, v]) => <tr key={label}><th>{label}</th><td>{sourceLine(v)}</td></tr>)}
            </tbody></table>
            <StandardsTable rows={standards} edits={w.edits} />
            <h3>Method</h3>
            <p>Permissible (working) values. Pressure is liquid from the top of the pour down to the maximum, then constant. Plywood as an interior span. The girder is solved as a continuous beam on the waler levels under that pressure, and its reactions load the walers. {single ? 'One-sided frames: the anchor line passes through the front foot, so the rear foot holds the overturning moment and the anchor takes the horizontal force.' : `Ties take the pressure; push-pull props take the larger of wind on the whole face (at least ${wind.minPressure} kPa) and the minimum line load at the top, moments about the base.`}</p>
            <h3>Checks</h3>
            {checks}
          </> },
          { title: 'Bill of quantities', body: quantities },
        ]} />
      )}
    </div>
  );
}
