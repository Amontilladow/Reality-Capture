import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { saveBlob } from '../../../lib/api/blob';
import { design as solve, type Design } from '../../../lib/forma/design';
import { writeDxf } from '../../../lib/forma/dxf';
import { newProject } from '../../../lib/forma/presets';
import { quantities } from '../../../lib/forma/quantities';
import type { Project } from '../../../lib/forma/types';
import { writeXlsx } from '../../../lib/forma/xlsx';
import { FORMA_ART, useFormaFavicon } from '../brand';
import { ChecksTable, Summary } from './ChecksTable';
import { slabStandards } from '../../../lib/forma/standards';
import { DocPanel, Missing, type Block } from './Doc';
import { useDocTables } from './docHooks';
import { DesignInputs, Legend, SlabInputs } from './Inputs';
import { PlanView, SectionView, type Layers } from './PlanView';
import { Report } from './Report';

const View3D = lazy(() => import('./View3D'));
const STORE = 'forma.project.v1';
const TABS = ['Plan', '3D', 'Section', 'Checks', 'Quantities', 'Options'] as const;

/** A saved project is accepted only if it has the shape the engine reads. */
function parseProject(text: string): Project {
  const p = JSON.parse(text) as Project;
  const ok = p && typeof p.name === 'string' && Array.isArray(p.slab?.outline) && Array.isArray(p.slab.openings) && Array.isArray(p.slab.beams)
    && Array.isArray(p.joists) && Array.isArray(p.bearers) && p.plywood && Array.isArray(p.props?.curve) && Array.isArray(p.joistSpacings) && p.basis && (!p.backProp || Array.isArray(p.backProp.levels));
  if (!ok) throw new Error('This file is not a FORMA project.');
  return p;
}

function stored(): Project {
  try {
    return parseProject(localStorage.getItem(STORE) ?? '');
  } catch {
    return newProject();
  }
}

const slug = (s: string) => s.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'forma';

export default function FormaStudio() {
  useFormaFavicon();
  const [project, setProject] = useState<Project>(stored);
  const [choice, setChoice] = useState(0);
  const [tab, setTab] = useState<(typeof TABS)[number]>('Plan');
  const [side, setSide] = useState<'Slab' | 'Design'>('Slab');
  const [layers, setLayers] = useState<Layers>({ joists: false, bearers: true, ledgers: true, loads: false });
  const [report, setReport] = useState(false);
  const [message, setMessage] = useState('');
  const [version, setVersion] = useState(0);
  const input = useDeferredValue(project);
  const result = useMemo(() => solve(input, choice), [input, choice]);
  const d = 'errors' in result ? null : (result as Design);

  useEffect(() => {
    try {
      localStorage.setItem(STORE, JSON.stringify(project));
    } catch {
      // Private mode: the project is kept for this visit only; Save file still works.
    }
  }, [project]);

  const change = (next: Partial<Project>) => {
    setProject((p) => ({ ...p, ...next }));
    setChoice(0);
  };
  const replace = (p: Project) => {
    setProject(p);
    setChoice(0);
    setVersion((v) => v + 1);
  };
  const file = (name: string, data: BlobPart, type: string) => saveBlob(new Blob([data], { type }), `${slug(project.name)}${name}`, 60_000);

  async function open(f: File) {
    try {
      replace(parseProject(await f.text()));
      setMessage('');
    } catch {
      setMessage('This file is not a FORMA project.');
    }
  }

  const docTables = useDocTables();
  const q = d && tab === 'Quantities' ? quantities(input, d) : null;

  return (
    <div className="fm fm-page fm-studio">
      <div className="fm-toolbar">
        <Link to="/projects/products/forma" aria-label="FORMA overview"><img src={FORMA_ART.horizontalDark} alt="FORMA by M4OS" /></Link>
        <Link to="/projects/products/forma/walls" className="fm-btn">Walls and columns</Link>
        <Link to="/projects/products/forma/scaffold" className="fm-btn">Access scaffold</Link>
        <input className="fm-name" aria-label="Project name" value={project.name} onChange={(e) => change({ name: e.target.value })} />
        <button type="button" className="fm-btn" onClick={() => replace({ ...newProject(), doc: project.doc })}>New</button>
        <label className="fm-btn relative overflow-hidden">Open file<input type="file" accept=".json" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void open(f); e.target.value = ''; }} /></label>
        <button type="button" className="fm-btn" onClick={() => file('.forma.json', JSON.stringify(project, null, 2), 'application/json')}>Save file</button>
        <button type="button" className="fm-btn" disabled={!d} onClick={() => d && file('_plan.dxf', writeDxf(input, d), 'application/dxf')}>DXF</button>
        <button type="button" className="fm-btn" disabled={!d} onClick={() => d && writeXlsx(input, d, docTables(input.doc, slabStandards(input), input.edits)).then((b) => file('.xlsx', b, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), () => setMessage('The Excel file could not be created.'))}>Excel</button>
        <button type="button" className="fm-btn fm-btn-primary" disabled={!d} onClick={() => setReport(true)}>Drawing and report</button>
      </div>
      {message && <p className="fm-notice text-sm mb-4" role="alert">{message}</p>}

      <div className="fm-work">
        <aside className="fm-card fm-inputs" aria-label="Inputs" key={version}>
          <Legend />
          <Missing onDoc={(doc) => change({ doc })} doc={project.doc} blocks={[
            ['Design basis', project.basis, (v) => change({ basis: v })],
            ['Plywood data', project.plywood, (v) => change({ plywood: { ...project.plywood, ...v } })],
            ...(['joists', 'bearers'] as const).flatMap((key) => project[key].map((m, i): Block => [`${key === 'joists' ? 'Joist' : 'Bearer'} data: ${m.name}`, m, (v) => change({ [key]: project[key].map((x, j) => (j === i ? { ...x, ...v } : x)) })])),
            ['Prop load table', project.props, (v) => change({ props: { ...project.props, ...v } })],
            ...(project.backProp ? [['Back-propping data', project.backProp, (v) => change({ backProp: { ...project.backProp!, ...v } })] as Block] : []),
          ]} />
          <DocPanel doc={project.doc} onChange={(doc) => change({ doc })} />
          <div className="fm-tabs">{(['Slab', 'Design'] as const).map((s) => <button key={s} type="button" aria-pressed={side === s} onClick={() => setSide(s)}>{s}</button>)}</div>
          {side === 'Slab' ? <SlabInputs project={project} change={change} /> : <DesignInputs project={project} change={change} />}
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
                <span className="fm-mono text-sm">{d.props.length} props · joists {d.option.joistSpacing} m · max {d.maxPropLoad.toFixed(1)} of {d.capacity.toFixed(1)} kN · {(d.props.length / d.area).toFixed(2)} props/m²</span>
              </div>
              <div className="fm-tabs">{TABS.map((t) => <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}>{t}</button>)}</div>
              {tab === 'Plan' && (
                <>
                  <div className="fm-layers">{(Object.keys(layers) as (keyof Layers)[]).map((k) => <label key={k} className="fm-tick"><input type="checkbox" checked={layers[k]} onChange={(e) => setLayers({ ...layers, [k]: e.target.checked })} /><span>{k === 'loads' ? 'prop loads (kN)' : k}</span></label>)}</div>
                  <PlanView project={input} design={d} layers={layers} />
                </>
              )}
              {tab === '3D' && <Suspense fallback={<p className="fm-muted text-sm">Loading 3D...</p>}><View3D project={input} design={d} /></Suspense>}
              {tab === 'Section' && <SectionView project={input} design={d} />}
              {tab === 'Checks' && <ChecksTable checks={d.checks} />}
              {q && (
                <div className="fm-scroll"><table className="fm-table"><thead><tr><th>Item</th><th>Size</th><th>Quantity</th></tr></thead><tbody>
                  {q.boq.map((l, i) => <tr key={i}><td>{l.item}</td><td>{l.size}</td><td className="fm-mono">{l.quantity} {l.unit}</td></tr>)}
                </tbody></table>
                  <h3 className="text-sm font-bold mt-4 mb-2">Cutting list</h3>
                  <table className="fm-table"><thead><tr><th>Member</th><th>Stock (m)</th><th>Cuts (m)</th><th>No.</th></tr></thead><tbody>
                    {q.cutting.map((c, i) => <tr key={i}><td>{c.member}</td><td className="fm-mono">{c.stock}</td><td className="fm-mono">{c.cuts.map((v) => v.toFixed(2)).join(' + ')}</td><td className="fm-mono">{c.count}</td></tr>)}
                  </tbody></table></div>
              )}
              {tab === 'Options' && (
                <div className="fm-scroll"><p className="text-sm fm-muted mb-2">Arrangements that pass the member and prop checks: fewest props first, then least timber.</p>
                  <table className="fm-table"><thead><tr><th>Joists</th><th>Bearers</th><th>Bearers run along</th><th>Max grid x × y (m)</th><th /></tr></thead><tbody>
                    {d.alternatives.map((o, i) => <tr key={i}><td>{o.joist.name} at {o.joistSpacing} m</td><td>{o.bearer.name}</td><td>{o.bearerDir}</td><td className="fm-mono">{o.maxX} × {o.maxY}</td>
                      <td><button type="button" className="fm-btn" aria-pressed={i === choice} onClick={() => setChoice(i)}>{i === choice ? 'In use' : 'Use'}</button></td></tr>)}
                  </tbody></table></div>
              )}
              <p className="fm-notice text-sm mt-4">Draft only. FORMA does not approve or release formwork: a qualified engineer must check and sign every output.</p>
            </>
          )}
        </main>
      </div>
      {report && d && <Report project={input} design={d} onClose={() => setReport(false)} />}
    </div>
  );
}
