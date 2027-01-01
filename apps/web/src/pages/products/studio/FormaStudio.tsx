import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Tabs } from '../../../components/ui/Tabs';
import { saveBlob } from '../../../lib/api/blob';
import { design as solve, type Design } from '../../../lib/forma/design';
import { writeDxf } from '../../../lib/forma/dxf';
import { newProject } from '../../../lib/forma/presets';
import { quantities } from '../../../lib/forma/quantities';
import type { Project } from '../../../lib/forma/types';
import { writeXlsx } from '../../../lib/forma/xlsx';
import { Workbench } from './Workbench';
import { slabStandards } from '../../../lib/forma/standards';
import { DocPanel, Missing, StandardsTable, type Block } from './Doc';
import { chooseProject, openBlocks, useChosenProject, useDocTables, useReportGaps } from './docHooks';
import { ComponentInputs, LoadInputs, SlabInputs } from './Inputs';
import { PlanView, SectionView, type Layers } from './PlanView';
import { Report } from './Report';

const View3D = lazy(() => import('./View3D'));
const STORE = 'forma.project.v1';
const VIEWS = ['Plan', '3D', 'Section', 'Quantities', 'Options'].map((v) => ({ key: v, label: v }));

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
  const [project, setProject] = useState<Project>(stored);
  const [choice, setChoice] = useState(0);
  const [tab, setTab] = useState('Plan');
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
      const opened = parseProject(await f.text());
      chooseProject(opened.doc?.projectId ?? '');
      replace(opened);
      setMessage('');
    } catch {
      setMessage('This file is not a FORMA project.');
    }
  }

  const docTables = useDocTables();
  const q = d && tab === 'Quantities' ? quantities(input, d) : null;
  const blocks: Block[] = [
            ['Design basis', project.basis, (v) => change({ basis: v })],
            ['Plywood data', project.plywood, (v) => change({ plywood: { ...project.plywood, ...v } })],
            ...(['joists', 'bearers'] as const).flatMap((key) => project[key].map((m, i): Block => [`${key === 'joists' ? 'Joist' : 'Bearer'} data: ${m.name}`, m, (v) => change({ [key]: project[key].map((x, j) => (j === i ? { ...x, ...v } : x)) })])),
            ['Prop load table', project.props, (v) => change({ props: { ...project.props, ...v } })],
            ...(project.backProp ? [['Back-propping data', project.backProp, (v) => change({ backProp: { ...project.backProp!, ...v } })] as Block] : []),
          ];
  const gaps = useReportGaps(project.doc);
  useChosenProject(project.doc, (doc) => change({ doc }));

  return (
    <>
      <Workbench
        tool="design" name={project.name} version={version} message={message}
        outcome={d} errors={'errors' in result ? result.errors : []}
        metrics={d ? [['Design load', `${d.loads.total.toFixed(2)} kN/m²`], ['Props', `${d.props.length}`], ['Max prop load', `${d.maxPropLoad.toFixed(1)} kN`], ['Prop capacity', `${d.capacity.toFixed(1)} kN`]] : []}
        missingCount={openBlocks(blocks).length + gaps.count}
        onReport={() => setReport(true)}
        actions={<>
          <button type="button" className="btn-ghost" onClick={() => replace({ ...newProject(), doc: project.doc })}>New</button>
          <label className="btn-secondary cursor-pointer">Open file<input type="file" accept=".json" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void open(f); e.target.value = ''; }} /></label>
          <button type="button" className="btn-secondary" onClick={() => file('.forma.json', JSON.stringify(project, null, 2), 'application/json')}>Save file</button>
        </>}
        stages={[
          { label: 'Project', body: <>
            <label className="fm-field panel p-4"><span>Design name</span><input value={project.name} onChange={(e) => change({ name: e.target.value })} /></label>
            <DocPanel open doc={project.doc} onChange={(doc) => change({ doc })} />
          </> },
          { label: 'Geometry', body: <SlabInputs project={project} change={change} /> },
          { label: 'Loads', body: <LoadInputs project={project} change={change} /> },
          { label: 'Components', body: <ComponentInputs project={project} change={change} /> },
        ]}
        missing={<Missing onDoc={(doc) => change({ doc })} doc={project.doc} blocks={blocks} />}
        assumptions={<>
          <p className="text-sm text-ink-300">Permissible stress method. Prop loads are taken from tributary areas on a plan grid. Beams run the full width of the slab. The printed report states the method in full.</p>
          <div className="fm-scroll"><StandardsTable rows={slabStandards(project)} edits={project.edits} /></div>
        </>}
        results={d && (
          <>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-secondary" onClick={() => file('_plan.dxf', writeDxf(input, d), 'application/dxf')}>Export DXF</button>
              <button type="button" className="btn-secondary" onClick={() => writeXlsx(input, d, docTables(input.doc, slabStandards(input), input.edits)).then((b) => file('.xlsx', b, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), () => setMessage('The Excel file could not be created.'))}>Export Excel</button>
            </div>
            <Tabs items={VIEWS} active={tab} onChange={setTab} />
            {tab === 'Plan' && (
              <div className="panel p-4">
                <div className="fm-layers">{(Object.keys(layers) as (keyof Layers)[]).map((k) => <label key={k} className="fm-tick"><input type="checkbox" checked={layers[k]} onChange={(e) => setLayers({ ...layers, [k]: e.target.checked })} /><span>{k === 'loads' ? 'prop loads (kN)' : k}</span></label>)}</div>
                <PlanView project={input} design={d} layers={layers} />
              </div>
            )}
            {tab === '3D' && <div className="panel p-4"><Suspense fallback={<p className="text-ink-500 text-sm">Loading 3D...</p>}><View3D project={input} design={d} /></Suspense></div>}
            {tab === 'Section' && <div className="panel p-4"><SectionView project={input} design={d} /></div>}
            {q && (
                <div className="panel p-4 fm-scroll"><table className="fm-table"><thead><tr><th>Item</th><th>Size</th><th>Quantity</th></tr></thead><tbody>
                  {q.boq.map((l, i) => <tr key={i}><td>{l.item}</td><td>{l.size}</td><td className="tabular-nums">{l.quantity} {l.unit}</td></tr>)}
                </tbody></table>
                  <h3 className="text-sm font-bold mt-4 mb-2">Cutting list</h3>
                  <table className="fm-table"><thead><tr><th>Member</th><th>Stock (m)</th><th>Cuts (m)</th><th>No.</th></tr></thead><tbody>
                    {q.cutting.map((c, i) => <tr key={i}><td>{c.member}</td><td className="tabular-nums">{c.stock}</td><td className="tabular-nums">{c.cuts.map((v) => v.toFixed(2)).join(' + ')}</td><td className="tabular-nums">{c.count}</td></tr>)}
                  </tbody></table></div>
            )}
            {tab === 'Options' && (
              <div className="panel p-4 fm-scroll"><p className="text-sm text-ink-500 mb-2">Arrangements that pass the member and prop checks: fewest props first, then least timber.</p>
                  <table className="fm-table"><thead><tr><th>Joists</th><th>Bearers</th><th>Bearers run along</th><th>Max grid x × y (m)</th><th /></tr></thead><tbody>
                    {d.alternatives.map((o, i) => <tr key={i}><td>{o.joist.name} at {o.joistSpacing} m</td><td>{o.bearer.name}</td><td>{o.bearerDir}</td><td className="tabular-nums">{o.maxX} × {o.maxY}</td>
                      <td><button type="button" className="btn-secondary h-8" aria-pressed={i === choice} onClick={() => setChoice(i)}>{i === choice ? 'In use' : 'Use'}</button></td></tr>)}
                  </tbody></table></div>
            )}
          </>
        )}
      />
      {report && d && <Report project={input} design={d} onClose={() => setReport(false)} />}
    </>
  );
}
