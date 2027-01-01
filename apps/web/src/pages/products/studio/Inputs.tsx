import { useState } from 'react';
import { bounds } from '../../../lib/forma/geometry';
import { readDxfOutlines, toSlab, type Outline } from '../../../lib/forma/dxf';
import { PROFILES } from '../../../lib/forma/profiles';
import { newProject } from '../../../lib/forma/presets';
import { applyStandard, slabStandards, type Std } from '../../../lib/forma/standards';
import { Tabs } from '../../../components/ui/Tabs';
import { Attachment } from './Doc';
import { useCanEditStandards, useUserName } from './docHooks';
import type { BackProp, Beam, Confirmable, Edits, Member, ProfileId, Project, Pt } from '../../../lib/forma/types';
import { Listbox } from '../../../components/ui/Listbox';

type Change = (next: Partial<Project>) => void;

/** preset: the example figure FORMA fills in; it stays marked until changed or the block is confirmed. */
export function Num({ label, value, onChange, step = 0.01, preset }: { label: string; value: number; onChange: (v: number) => void; step?: number; preset?: number }) {
  // Text is kept while typing so "0." or an empty box does not snap back.
  const [text, setText] = useState<string | null>(null);
  return (
    <label className={value === preset ? 'fm-field fm-example' : 'fm-field'}>
      <span>{label}{value === preset && <em className="fm-tag">Example</em>}</span>
      <input type="number" inputMode="decimal" step={step} value={text ?? String(Number.isFinite(value) ? Math.round(value * 1e4) / 1e4 : '')}
        onChange={(e) => { setText(e.target.value); const v = e.target.valueAsNumber; if (Number.isFinite(v)) onChange(v); }}
        onBlur={() => setText(null)} />
    </label>
  );
}

/** A value from a standard: locked until the engineer presses Edit, and marked with who changed it. */
export function StdNum({ std, edits, onChange, step = 0.01 }: { std: Std; edits?: Edits; onChange: (std: Std, value: number) => void; step?: number }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const edited = std.value !== std.standard;
  const by = edits?.[std.key]?.by;
  const allowed = useCanEditStandards();
  return (
    <div className={`fm-field fm-wide ${edited ? 'fm-edited' : 'fm-std'}`}>
      <span>{std.label}<em className="fm-tag">{edited ? (by ? `Edited by ${by}` : 'Edited') : std.source}</em></span>
      <div className="fm-std-row">
        <input type="number" inputMode="decimal" aria-label={std.label} step={step} readOnly={!open} value={text ?? String(Math.round(std.value * 1e4) / 1e4)}
          onChange={(e) => { setText(e.target.value); const v = e.target.valueAsNumber; if (Number.isFinite(v)) onChange(std, v); }}
          onBlur={() => setText(null)} />
        {allowed && <button type="button" className="btn-ghost h-8" aria-label={`${open ? 'Lock' : 'Edit'} ${std.label}`} onClick={() => setOpen(!open)}>{open ? 'Done' : 'Edit'}</button>}
        {allowed && edited && <button type="button" className="btn-ghost h-8" aria-label={`Use the standard ${std.label}`} onClick={() => { setText(null); setOpen(false); onChange(std, std.standard); }}>Use {std.standard}</button>}
      </div>
    </div>
  );
}

export function Legend() {
  const allowed = useCanEditStandards();
  return (
    <>
      <p className="fm-legend"><span className="fm-key">Your input</span><span className="fm-key fm-key-std">From a standard (locked)</span><span className="fm-key fm-key-edited">Edited</span><span className="fm-key fm-key-example">Example, replace</span></p>
      {!allowed && <p className="fm-legend text-ink-500">Only technical managers, structural engineers and the super admin can edit standard values.</p>}
    </>
  );
}

export function List({ label, value, onChange }: { label: string; value: number[]; onChange: (v: number[]) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <label className="fm-field fm-wide">
      <span>{label}</span>
      <input value={text ?? value.join(', ')} onBlur={() => setText(null)}
        onChange={(e) => { setText(e.target.value); const v = e.target.value.split(/[,\s]+/).map(Number).filter((n) => n > 0); if (v.length) onChange(v); }} />
    </label>
  );
}

export function Confirm({ value, onChange }: { value: Confirmable; onChange: (v: Confirmable) => void }) {
  return (
    <div className="fm-confirm">
      <label className="fm-field fm-wide"><span>Source (document, certificate, approval)</span>
        <input value={value.source} onChange={(e) => onChange({ ...value, confirmed: false, source: e.target.value })} />
      </label>
      <Attachment value={value} onChange={onChange} what="these values" />
      <label className="fm-tick"><input type="checkbox" checked={value.confirmed} disabled={!value.source.trim()} onChange={(e) => onChange({ ...value, confirmed: e.target.checked })} />
        <span>I have checked these values against this source</span>
      </label>
    </div>
  );
}

export const Group = ({ title, children, open = false }: { title: string; children: React.ReactNode; open?: boolean }) => (
  <details className="panel p-4 fm-group" open={open}><summary>{title}</summary><div className="fm-fields">{children}</div></details>
);

function Import({ onSlab }: { onSlab: (outline: Pt[], openings: Pt[][]) => void }) {
  const [found, setFound] = useState<{ outlines: Outline[]; curved: boolean } | null>(null);
  const [message, setMessage] = useState('');
  const [index, setIndex] = useState(0);
  const [layer, setLayer] = useState('');
  const [unit, setUnit] = useState(0.001);

  async function read(file: File) {
    setFound(null);
    setMessage('Reading drawing...');
    try {
      let text: string;
      if (/\.dwg$/i.test(file.name)) {
        const worker = new Worker(new URL('../../../components/file-viewer/dwg.worker.ts', import.meta.url), { type: 'module' });
        const data = await file.arrayBuffer();
        text = await new Promise<string>((resolve, reject) => {
          worker.onmessage = (e: MessageEvent<{ ok: boolean; dxf: ArrayBuffer; error?: string }>) => (e.data.ok ? resolve(new TextDecoder().decode(e.data.dxf)) : reject(new Error(e.data.error)));
          worker.onerror = () => reject(new Error('The DWG converter could not start.'));
          worker.postMessage(data, [data]);
        }).finally(() => worker.terminate());
      } else text = await file.text();
      const r = readDxfOutlines(text);
      if (!r.outlines.length) return setMessage('No closed polylines found. Draw the slab edge as one closed polyline, or type the outline below.');
      r.outlines.sort((a, b) => b.area - a.area);
      const extent = Math.sqrt(r.outlines[0].area);
      setUnit(extent > 500 ? 0.001 : 1);
      setIndex(0);
      setLayer(r.outlines[1]?.layer ?? r.outlines[0].layer);
      setFound(r);
      setMessage(r.curved ? 'Curved edges are read as straight lines: check the outline.' : '');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'The drawing could not be read.');
    }
  }

  const layers = [...new Set(found?.outlines.map((o) => o.layer))];
  return (
    <div className="fm-wide">
      <label className="fm-field"><span>Import slab outline from DWG or DXF</span>
        <input type="file" accept=".dwg,.dxf" onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f); e.target.value = ''; }} />
      </label>
      {message && <p className="text-sm text-ink-500" role="status">{message}</p>}
      {found && (
        <div className="fm-fields">
          <label className="fm-field fm-wide"><span>Slab edge</span>
            <Listbox aria-label="Slab edge" value={index} onChange={(e) => setIndex(Number(e.target.value))}>
              {found.outlines.slice(0, 40).map((o, i) => <option key={i} value={i}>{o.layer}: {(o.area * unit * unit).toFixed(1)} m²</option>)}
            </Listbox>
          </label>
          <label className="fm-field"><span>Openings layer</span><Listbox aria-label="Openings layer" value={layer} onChange={(e) => setLayer(e.target.value)}>{layers.map((l) => <option key={l}>{l}</option>)}</Listbox></label>
          <label className="fm-field"><span>Drawing unit</span><Listbox aria-label="Drawing unit" value={unit} onChange={(e) => setUnit(Number(e.target.value))}><option value={0.001}>mm</option><option value={0.01}>cm</option><option value={1}>m</option></Listbox></label>
          <button type="button" className="btn-secondary fm-wide" onClick={() => { const s = toSlab(found.outlines, index, layer, unit); onSlab(s.outline, s.openings); setFound(null); setMessage(`Outline imported. Openings: ${s.openings.length}. Beams are not read from the drawing; add them below.`); }}>Use this outline</button>
        </div>
      )}
    </div>
  );
}

export function SlabInputs({ project, change }: { project: Project; change: Change }) {
  const { slab } = project;
  const set = (next: Partial<Project['slab']>) => change({ slab: { ...slab, ...next } });
  const box = bounds(slab.outline);
  const beam = (i: number, next: Partial<Beam>) => set({ beams: slab.beams.map((b, j) => (j === i ? { ...b, ...next } : b)) });
  const opening = (i: number, x: number, y: number, w: number, h: number) =>
    set({ openings: slab.openings.map((o, j) => (j === i ? [[x, y], [x + w, y], [x + w, y + h], [x, y + h]] : o)) });
  const [outline, setOutline] = useState<string | null>(null);
  const rect = (w: number, h: number) => set({ outline: [[0, 0], [w, 0], [w, h], [0, h]] });
  return (
    <>
      <Group title="Slab" open>
        <Import onSlab={(o, h) => set({ outline: o, openings: h })} />
        <Num label="Thickness (m)" value={slab.thickness} onChange={(v) => set({ thickness: v })} />
        <Num label="Base to soffit (m)" value={project.soffitHeight} onChange={(v) => change({ soffitHeight: v })} />
        <Num label="Length x (m), rectangle" value={box.x1 - box.x0} onChange={(v) => rect(v, box.y1 - box.y0)} />
        <Num label="Width y (m), rectangle" value={box.y1 - box.y0} onChange={(v) => rect(box.x1 - box.x0, v)} />
        <label className="fm-field fm-wide"><span>Outline corners, one "x, y" per line (m)</span>
          <textarea rows={5} value={outline ?? slab.outline.map((p) => p.join(', ')).join('\n')} onBlur={() => setOutline(null)}
            onChange={(e) => { setOutline(e.target.value); const pts = e.target.value.split('\n').map((l) => l.split(/[,;\s]+/).filter(Boolean).map(Number)).filter((v) => v.length === 2 && v.every(Number.isFinite)) as Pt[]; if (pts.length >= 3) set({ outline: pts }); }} />
        </label>
      </Group>
      <Group title={`Openings (${slab.openings.length})`}>
        {slab.openings.map((o, i) => {
          const b = bounds(o), w = b.x1 - b.x0, h = b.y1 - b.y0;
          return (
            <div key={i} className="fm-row fm-wide">
              <Num label="x" value={b.x0} onChange={(v) => opening(i, v, b.y0, w, h)} />
              <Num label="y" value={b.y0} onChange={(v) => opening(i, b.x0, v, w, h)} />
              <Num label="Size x" value={w} onChange={(v) => opening(i, b.x0, b.y0, v, h)} />
              <Num label="Size y" value={h} onChange={(v) => opening(i, b.x0, b.y0, w, v)} />
              <button type="button" className="btn-ghost h-8" aria-label={`Remove opening ${i + 1}`} onClick={() => set({ openings: slab.openings.filter((_, j) => j !== i) })}>Remove</button>
            </div>
          );
        })}
        <button type="button" className="btn-ghost h-8 fm-wide justify-self-start" onClick={() => { const x = box.x0 + 1, y = box.y0 + 1; set({ openings: [...slab.openings, [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]]] }); }}>Add opening</button>
      </Group>
      <Group title={`Drop beams (${slab.beams.length})`}>
        <p className="text-sm text-ink-500 fm-wide">A beam runs the full width of the slab, along x or along y.</p>
        {slab.beams.map((b, i) => (
          <div key={i} className="fm-row fm-wide">
            <label className="fm-field"><span>Runs along</span><Listbox aria-label="Runs along" value={b.axis} onChange={(e) => beam(i, { axis: e.target.value as 'x' | 'y' })}><option value="x">y, at x =</option><option value="y">x, at y =</option></Listbox></label>
            <Num label="At (m)" value={b.at} onChange={(v) => beam(i, { at: v })} />
            <Num label="Width (m)" value={b.width} onChange={(v) => beam(i, { width: v })} />
            <Num label="Depth incl. slab (m)" value={b.depth} onChange={(v) => beam(i, { depth: v })} />
            <button type="button" className="btn-ghost h-8" aria-label={`Remove beam ${i + 1}`} onClick={() => set({ beams: slab.beams.filter((_, j) => j !== i) })}>Remove</button>
          </div>
        ))}
        <button type="button" className="btn-ghost h-8 fm-wide justify-self-start" onClick={() => set({ beams: [...slab.beams, { axis: 'x', at: (box.x0 + box.x1) / 2, width: 0.3, depth: slab.thickness + 0.35 }] })}>Add beam</button>
      </Group>
    </>
  );
}

function BackPropInputs({ project, change }: { project: Project; change: Change }) {
  const bp = project.backProp;
  // Figures change, so the engineer confirms them again.
  const set = (next: Partial<BackProp>) => bp && change({ backProp: { ...bp, confirmed: false, ...next } });
  const level = (i: number, next: Partial<BackProp['levels'][number]>) => set({ levels: bp!.levels.map((l, j) => (j === i ? { ...l, ...next } : l)) });
  return (
    <Group title={`Back-propping (${bp ? `${bp.levels.length} floors` : 'off'})`}>
      <label className="fm-tick fm-wide"><input type="checkbox" checked={!!bp} onChange={(e) => change({ backProp: e.target.checked ? { swl: 20, levels: [{ capacity: 5, available: 50, grid: 1.8 }], confirmed: false, source: '' } : undefined })} /><span>Check the floors below the pour</span></label>
      {bp && (
        <>
          <Num label="Allowable load per back-prop (kN)" value={bp.swl} step={1} onChange={(v) => set({ swl: v })} />
          {bp.levels.map((l, i) => (
            <div key={i} className="fm-row fm-wide">
              <p className="text-sm fm-wide">Floor {i + 1} under the pour</p>
              <Num label="Design imposed load (kN/m²)" value={l.capacity} step={0.5} onChange={(v) => level(i, { capacity: v })} />
              <Num label="Available now (%)" value={l.available} step={5} onChange={(v) => level(i, { available: v })} />
              <Num label="Prop grid below it (m)" value={l.grid} step={0.1} onChange={(v) => level(i, { grid: v })} />
              <button type="button" className="btn-ghost h-8" aria-label={`Remove floor ${i + 1}`} onClick={() => set({ levels: bp.levels.filter((_, j) => j !== i) })}>Remove</button>
            </div>
          ))}
          <button type="button" className="btn-ghost h-8 fm-wide justify-self-start" onClick={() => set({ levels: [...bp.levels, { capacity: 5, available: 70, grid: 2 }] })}>Add floor</button>
          <Confirm value={bp} onChange={(v) => change({ backProp: { ...bp, ...v } })} />
        </>
      )}
    </Group>
  );
}

export function LoadInputs({ project, change }: { project: Project; change: Change }) {
  const profile = PROFILES[project.profile];
  const { props } = project;
  const me = useUserName();
  const mayEdit = useCanEditStandards();
  const std = (s: Std, step?: number) => <StdNum key={s.key} std={s} edits={project.edits} step={step} onChange={(x, v) => change(applyStandard(project, x, v, me))} />;
  const [gamma, ...limits] = slabStandards(project);
  return (
    <>
      <Group title="Design basis" open>
        <label className="fm-field fm-wide"><span>Standard</span>
          <Listbox aria-label="Standard" value={project.profile} disabled={!mayEdit && !!Object.keys(project.profileEdits ?? {}).length} onChange={(e) => change({ profile: e.target.value as ProfileId, basis: { confirmed: false, source: '' }, profileEdits: undefined, edits: project.edits?.gammaConcrete ? { gammaConcrete: project.edits.gammaConcrete } : {} })}>
            {Object.entries(PROFILES).map(([id, p]) => <option key={id} value={id}>{p.title}</option>)}
          </Listbox>
        </label>
        <p className="text-sm text-ink-500 fm-wide">{profile.note}</p>
        {std(gamma, 0.5)}
        {limits.map((s) => std(s))}
        <Num label="Lift height (m)" value={project.lift} step={0.5} onChange={(v) => change({ lift: v })} />
        <label className="fm-tick fm-wide"><input type="checkbox" checked={project.hotClimate} onChange={(e) => change({ hotClimate: e.target.checked })} /><span>Hot climate reduction on timber and plywood</span></label>
        <Confirm value={project.basis} onChange={(v) => change({ basis: v })} />
      </Group>
      <BackPropInputs project={project} change={change} />
      <Group title="Spacing choices">
        <List label="Joist spacings (m)" value={project.joistSpacings} onChange={(v) => change({ joistSpacings: v })} />
        <List label="Ledger lengths (m)" value={props.ledgers} onChange={(v) => change({ props: { ...props, ledgers: v, confirmed: false } })} />
        <List label="Standard lengths (m)" value={props.standards} onChange={(v) => change({ props: { ...props, standards: v, confirmed: false } })} />
      </Group>
    </>
  );
}

const PARTS = [{ key: 'plywood', label: 'Plywood' }, { key: 'joists', label: 'Joists' }, { key: 'bearers', label: 'Bearers' }, { key: 'props', label: 'Props' }];

export function ComponentInputs({ project, change }: { project: Project; change: Change }) {
  const [part, setPart] = useState('plywood');
  const member = (key: 'joists' | 'bearers', i: number, next: Partial<Member>) => change({ [key]: project[key].map((m, j) => (j === i ? { ...m, ...next } : m)) });
  const { plywood, props } = project;
  const base = newProject();
  const pre = (confirmed: boolean, v: number | undefined) => (confirmed ? undefined : v);
  return (
    <>
      <Tabs items={PARTS} active={part} onChange={setPart} />
      {part === 'plywood' && (
        <Group title={`Plywood: ${plywood.name}`} open>
        <Num label="Thickness (mm)" value={plywood.thickness} step={1} preset={pre(plywood.confirmed, base.plywood.thickness)} onChange={(v) => change({ plywood: { ...plywood, thickness: v, confirmed: false } })} />
        <Num label="M (kNm/m)" preset={pre(plywood.confirmed, base.plywood.M)} value={plywood.M} onChange={(v) => change({ plywood: { ...plywood, M: v, confirmed: false } })} />
        <Num label="V (kN/m)" preset={pre(plywood.confirmed, base.plywood.Q)} value={plywood.Q} onChange={(v) => change({ plywood: { ...plywood, Q: v, confirmed: false } })} />
        <Num label="EI (kNm²/m)" preset={pre(plywood.confirmed, base.plywood.EI)} value={plywood.EI} onChange={(v) => change({ plywood: { ...plywood, EI: v, confirmed: false } })} />
        <Confirm value={plywood} onChange={(v) => change({ plywood: { ...plywood, ...v } })} />
        </Group>
      )}
      {(part === 'joists' || part === 'bearers') && project[part].map((m, i) => (
        <Group key={m.id} title={`${part === 'joists' ? 'Joist' : 'Bearer'}: ${m.name}`} open={i === 0}>
          <Num label="M (kNm)" preset={pre(m.confirmed, base[part].find((b) => b.id === m.id)?.M)} value={m.M} onChange={(v) => member(part, i, { M: v, confirmed: false })} />
          <Num label="V (kN)" preset={pre(m.confirmed, base[part].find((b) => b.id === m.id)?.Q)} value={m.Q} onChange={(v) => member(part, i, { Q: v, confirmed: false })} />
          <Num label="EI (kNm²)" preset={pre(m.confirmed, base[part].find((b) => b.id === m.id)?.EI)} value={m.EI} onChange={(v) => member(part, i, { EI: v, confirmed: false })} />
          <List label="Stock lengths (m)" value={m.stock} onChange={(v) => member(part, i, { stock: v })} />
          <Confirm value={m} onChange={(v) => member(part, i, v)} />
        </Group>
      ))}
      {part === 'props' && (
        <Group title={`Props: ${props.name}`} open>
        {props.curve.map((c, i) => (
          <Num key={i} label={`Allowable kN at ${c.L} m`} value={c.P} step={0.1} preset={pre(props.confirmed, base.props.curve[i]?.P)} onChange={(v) => change({ props: { ...props, confirmed: false, curve: props.curve.map((x, j) => (j === i ? { ...x, P: v } : x)) } })} />
        ))}
        <Num label="Jack safe load (kN)" value={props.jackSwl} step={1} preset={pre(props.confirmed, base.props.jackSwl)} onChange={(v) => change({ props: { ...props, jackSwl: v, confirmed: false } })} />
        <Num label="Max jack extension (m)" preset={pre(props.confirmed, base.props.jackMax)} value={props.jackMax} onChange={(v) => change({ props: { ...props, jackMax: v, confirmed: false } })} />
        <Confirm value={props} onChange={(v) => change({ props: { ...props, ...v } })} />
        </Group>
      )}
    </>
  );
}
