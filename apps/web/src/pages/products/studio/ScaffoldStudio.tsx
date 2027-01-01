import { useEffect, useMemo, useState } from 'react';
import { Tabs } from '../../../components/ui/Tabs';
import { saveBlob } from '../../../lib/api/blob';
import { designScaffold, newScaffold, scaffoldDxf, scaffoldQuantities, scaffoldXlsx, windPressure, type Scaffold, type ScaffoldDesign } from '../../../lib/forma/scaffold';
import { ChecksTable } from './ChecksTable';
import { Workbench } from './Workbench';
import { applyStandard, scaffoldStandards } from '../../../lib/forma/standards';
import { DocPanel, Missing, StandardsTable, type Block } from './Doc';
import { chooseProject, openBlocks, sourceLine, useChosenProject, useDocTables, useReportGaps, useUserName } from './docHooks';
import { Confirm, Group, Num, StdNum } from './Inputs';
import { Elevation, Section } from './ScaffoldViews';
import { Sheets } from './Sheets';
import { Listbox } from '../../../components/ui/Listbox';

const STORE = 'forma.scaffold.v1';
const VIEWS = ['Elevation', 'Section', 'Quantities'].map((v) => ({ key: v, label: v }));
const LOAD_CLASSES = [0.75, 1.5, 2, 3, 4.5, 6];

/** A saved scaffold is accepted only if every block the engine reads is there. */
function parse(text: string): Scaffold {
  const s = JSON.parse(text) as Scaffold;
  if (!(s && typeof s.name === 'string' && s.loading && s.components?.system && Array.isArray(s.components.system.curve) && s.board && s.ties && s.ground)) {
    throw new Error('This file is not a FORMA scaffold.');
  }
  return { ...s, loading: { ...newScaffold().loading, ...s.loading } };
}

function stored(): Scaffold {
  try {
    return parse(localStorage.getItem(STORE) ?? '');
  } catch {
    return newScaffold();
  }
}

type Blocks = 'loading' | 'components' | 'board' | 'ties' | 'ground';

export default function ScaffoldStudio() {
  const [s, setS] = useState<Scaffold>(stored);
  const [tab, setTab] = useState('Elevation');
  const [report, setReport] = useState(false);
  const [message, setMessage] = useState('');
  const [version, setVersion] = useState(0);
  const result = useMemo(() => designScaffold(s), [s]);
  const d = 'errors' in result ? null : (result as ScaffoldDesign);

  useEffect(() => {
    try {
      localStorage.setItem(STORE, JSON.stringify(s));
    } catch {
      // Private mode: kept for this visit only; Save file still works.
    }
  }, [s]);

  const change = (next: Partial<Scaffold>) => setS((v) => ({ ...v, ...next }));
  /** Any changed figure in a block has to be confirmed again. */
  const block = <K extends Blocks>(key: K, next: Partial<Scaffold[K]>) => setS((v) => ({ ...v, [key]: { ...v[key], confirmed: false, ...next } }));
  const confirm = (key: Blocks) => (c: { confirmed: boolean; source: string }) => setS((v) => ({ ...v, [key]: { ...v[key], ...c } }));
  const replace = (next: Scaffold) => {
    setS(next);
    setVersion((v) => v + 1);
  };
  const file = (name: string, data: BlobPart, type: string) => saveBlob(new Blob([data], { type }), `${s.name.replace(/[^A-Za-z0-9]+/g, '_') || 'scaffold'}${name}`, 60_000);

  async function open(f: File) {
    try {
      const opened = parse(await f.text());
      chooseProject(opened.doc?.projectId ?? '');
      replace(opened);
      setMessage('');
    } catch {
      setMessage('This file is not a FORMA scaffold.');
    }
  }

  const { loading: l, components: c, board, ties, ground } = s;
  const me = useUserName();
  const docTables = useDocTables();
  const standards = scaffoldStandards(s);
  const std = (key: string, step?: number) => <StdNum std={standards.find((x) => x.key === key)!} edits={s.edits} step={step} onChange={(x, v) => setS((data) => applyStandard(data, x, v, me))} />;
  const base = newScaffold();
  const pre = (confirmed: boolean, v: number) => (confirmed ? undefined : v);
  const boq = d ? scaffoldQuantities(s, d) : [];
  const checks = d && <ChecksTable checks={d.checks} />;
  const quantities = (
    <div className="panel p-4 fm-scroll"><table className="fm-table"><thead><tr><th>Item</th><th>Size</th><th>Quantity</th></tr></thead><tbody>
      {boq.map((b, i) => <tr key={i}><td>{b.item}</td><td>{b.size}</td><td className="tabular-nums">{b.quantity} {b.unit}</td></tr>)}
    </tbody></table></div>
  );

  const blocks: Block[] = [['Loading and wind data', l, confirm('loading')], ['Component data', c, confirm('components')], ['Board data', board, confirm('board')], ['Tie and anchor data', ties, confirm('ties')], ['Ground data', ground, confirm('ground')]];
  const gaps = useReportGaps(s.doc);
  useChosenProject(s.doc, (doc) => change({ doc }));

  return (
    <>
      <Workbench
        tool="scaffold" name={s.name} version={version} message={message}
        outcome={d} errors={'errors' in result ? result.errors : []}
        metrics={d ? [['Bays × lifts', `${d.bays} × ${d.lifts}`], ['Leg load', `${d.legLoad.toFixed(1)} kN`], ['Leg capacity', `${d.capacity.toFixed(1)} kN`], ['Tie force', `${d.tieForce.toFixed(2)} kN`]] : []}
        missingCount={openBlocks(blocks).length + gaps.count}
        onReport={() => setReport(true)}
        actions={<>
          <button type="button" className="btn-ghost" onClick={() => replace({ ...newScaffold(), doc: s.doc })}>New</button>
          <label className="btn-secondary cursor-pointer">Open file<input type="file" accept=".json" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void open(f); e.target.value = ''; }} /></label>
          <button type="button" className="btn-secondary" onClick={() => file('.scaffold.json', JSON.stringify(s, null, 2), 'application/json')}>Save file</button>
        </>}
        stages={[
          { label: 'Project', body: <>
            <label className="fm-field panel p-4"><span>Scaffold name</span><input value={s.name} onChange={(e) => change({ name: e.target.value })} /></label>
            <DocPanel open doc={s.doc} onChange={(doc) => change({ doc })} />
          </> },
          { label: 'Geometry', body: <>
          <Group title="Geometry" open>
            <Num label="Height (m)" value={s.height} step={0.5} onChange={(v) => change({ height: v })} />
            <Num label="Length along wall (m)" value={s.length} step={0.5} onChange={(v) => change({ length: v })} />
            <Num label="Width (m)" value={s.width} step={0.1} onChange={(v) => change({ width: v })} />
            <Num label="Bay length (m)" value={s.bay} step={0.1} onChange={(v) => change({ bay: v })} />
            <Num label="Lift height (m)" value={s.lift} step={0.5} onChange={(v) => change({ lift: v })} />
            <Num label="Boarded platforms" value={s.platforms} step={1} onChange={(v) => change({ platforms: v })} />
            <Num label="Transom spaces per bay" value={s.transomSpaces} step={1} onChange={(v) => change({ transomSpaces: v })} />
          </Group>
          </> },
          { label: 'Loads', body: <>
          <Group title="Loads and wind" open>
            <label className="fm-field fm-wide"><span>Imposed load (kN/m²)</span>
              <Listbox aria-label="Imposed load (kN/m²)" value={l.imposed} onChange={(e) => block('loading', { imposed: Number(e.target.value) })}>
                {LOAD_CLASSES.map((v, i) => <option key={v} value={v}>Class {i + 1}: {v} kN/m²</option>)}
              </Listbox>
            </label>
            <Num label="Platforms at full load" value={l.fullPlatforms} step={1} onChange={(v) => block('loading', { fullPlatforms: v })} />
            <Num label="Platforms at half load" value={l.halfPlatforms} step={1} onChange={(v) => block('loading', { halfPlatforms: v })} />
            <Num label="Design wind speed (m/s)" value={l.windSpeed} step={1} onChange={(v) => block('loading', { windSpeed: v })} />
            <Num label="Wind during erection (m/s)" value={l.erectionWind} step={1} onChange={(v) => block('loading', { erectionWind: v })} />
            {std('loading.forceCoeff', 0.1)}
            <Num label="Face solidity (1 if sheeted)" value={l.solidity} step={0.05} onChange={(v) => block('loading', { solidity: v })} />
            {std('loading.deflRatio', 10)}
            {std('loading.notional', 0.005)}
            <p className="text-sm text-ink-500 fm-wide">Wind pressure {windPressure(l.windSpeed).toFixed(3)} kPa (0.613 V²). Take the speed from the project wind data.</p>
            <Confirm value={l} onChange={confirm('loading')} />
          </Group>
          </> },
          { label: 'Components', body: <>
          <Group title="Ties and anchors" open>
            <Num label="Tie spacing along (m)" value={ties.horizontal} step={0.1} onChange={(v) => block('ties', { horizontal: v })} />
            <Num label="Tie spacing up (m)" value={ties.vertical} step={0.5} onChange={(v) => block('ties', { vertical: v })} />
            <Num label="Couplers per tie" value={ties.couplers} step={1} onChange={(v) => block('ties', { couplers: v })} />
            <Num label="Anchors per tie" value={ties.anchors} step={1} onChange={(v) => block('ties', { anchors: v })} />
            <Num label="Allowable per anchor (kN)" preset={pre(ties.confirmed, base.ties.anchorAllowable)} value={ties.anchorAllowable} step={0.5} onChange={(v) => block('ties', { anchorAllowable: v })} />
            <Num label="Height before first tie (m)" value={ties.firstTieHeight} step={0.5} onChange={(v) => block('ties', { firstTieHeight: v })} />
            <Confirm value={ties} onChange={confirm('ties')} />
          </Group>
          <Group title="Components">
            {c.system.curve.map((p, i) => (
              <Num key={i} label={`Standard, kN at ${p.L} m`} value={p.P} step={0.1} preset={pre(c.confirmed, base.components.system.curve[i]?.P)} onChange={(v) => block('components', { system: { ...c.system, curve: c.system.curve.map((x, j) => (j === i ? { ...x, P: v } : x)) } })} />
            ))}
            <Num label="Jack safe load (kN)" preset={pre(c.confirmed, base.components.system.jackSwl)} value={c.system.jackSwl} step={1} onChange={(v) => block('components', { system: { ...c.system, jackSwl: v } })} />
            <Num label="Coupler slip (kN)" preset={pre(c.confirmed, base.components.system.couplerSwl)} value={c.system.couplerSwl} step={0.1} onChange={(v) => block('components', { system: { ...c.system, couplerSwl: v } })} />
            <Num label="Standard weight (kN/m)" preset={pre(c.confirmed, base.components.standardWeight)} value={c.standardWeight} step={0.005} onChange={(v) => block('components', { standardWeight: v })} />
            <Num label="Ledger weight (kN/m)" preset={pre(c.confirmed, base.components.tubeWeight)} value={c.tubeWeight} step={0.005} onChange={(v) => block('components', { tubeWeight: v })} />
            <Num label="Brace one bay in" value={c.braceEvery} step={1} onChange={(v) => block('components', { braceEvery: v })} />
            <Confirm value={c} onChange={confirm('components')} />
          </Group>
          <Group title="Boards">
            <Num label="Board width (m)" preset={pre(board.confirmed, base.board.width)} value={board.width} onChange={(v) => block('board', { width: v })} />
            <Num label="Board weight (kN/m²)" preset={pre(board.confirmed, base.board.self)} value={board.self} onChange={(v) => block('board', { self: v })} />
            <Num label="M (kNm)" preset={pre(board.confirmed, base.board.M)} value={board.M} onChange={(v) => block('board', { M: v })} />
            <Num label="V (kN)" preset={pre(board.confirmed, base.board.Q)} value={board.Q} onChange={(v) => block('board', { Q: v })} />
            <Num label="EI (kNm²)" preset={pre(board.confirmed, base.board.EI)} value={board.EI} onChange={(v) => block('board', { EI: v })} />
            <Confirm value={board} onChange={confirm('board')} />
          </Group>
          <Group title="Base">
            <Num label="Sole board area (m²)" preset={pre(ground.confirmed, base.ground.soleArea)} value={ground.soleArea} onChange={(v) => block('ground', { soleArea: v })} />
            <Num label="Allowable bearing (kPa)" preset={pre(ground.confirmed, base.ground.bearing)} value={ground.bearing} step={10} onChange={(v) => block('ground', { bearing: v })} />
            <Confirm value={ground} onChange={confirm('ground')} />
          </Group>
          </> },
        ]}
        missing={<Missing onDoc={(doc) => change({ doc })} doc={s.doc} blocks={blocks} />}
        assumptions={<>
          <p className="text-sm text-ink-300">Permissible stress. Loads per standard of an intermediate frame: half the width, one bay. Boards and tubes as simple spans. Wind pressure 0.613 V².</p>
          <div className="fm-scroll"><StandardsTable rows={standards} edits={s.edits} /></div>
        </>}
        results={d && (
          <>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-secondary" onClick={() => file('_elevation.dxf', scaffoldDxf(s, d), 'application/dxf')}>Export DXF</button>
              <button type="button" className="btn-secondary" onClick={() => scaffoldXlsx(s, d, docTables(s.doc, standards, s.edits)).then((b) => file('.xlsx', b, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), () => setMessage('The Excel file could not be created.'))}>Export Excel</button>
            </div>
            <Tabs items={VIEWS} active={tab} onChange={setTab} />
            {tab === 'Elevation' && <div className="panel p-4"><Elevation s={s} d={d} /></div>}
            {tab === 'Section' && <div className="panel p-4"><Section s={s} d={d} /></div>}
            {tab === 'Quantities' && quantities}
          </>
        )}
      />
      {report && d && (
        <Sheets doc={s.doc} name={s.name} result={d.overall} onClose={() => setReport(false)} sheets={[
          { title: 'Access scaffold elevation and section', body: <><Elevation s={s} d={d} /><Section s={s} d={d} /></> },
          { title: 'Calculation report', body: <>
            <h3>Design basis</h3>
            <table><tbody>
              <tr><th>Geometry</th><td>{s.height} m high, {d.bays} bays of {s.bay} m, {s.width} m wide, {d.lifts} lifts of {s.lift} m, {s.platforms} boarded platforms</td></tr>
              <tr><th>Loads</th><td>{l.imposed} kN/m² on {l.fullPlatforms} platform(s) in full and {l.halfPlatforms} at half; per standard: dead {d.legDead.toFixed(2)} kN, imposed {d.legLive.toFixed(2)} kN</td></tr>
              <tr><th>Wind</th><td>{l.windSpeed} m/s ({windPressure(l.windSpeed).toFixed(3)} kPa), force coefficient {l.forceCoeff}, solidity {l.solidity}; {l.erectionWind} m/s during erection</td></tr>
              {([['Loading and wind', l], ['Components', c], ['Boards', board], ['Ties', ties], ['Ground', ground]] as const).map(([label, v]) => <tr key={label}><th>{label}</th><td>{sourceLine(v)}</td></tr>)}
            </tbody></table>
            <StandardsTable rows={standards} edits={s.edits} />
            <h3>Method</h3>
            <p>Permissible stress. Loads per standard of an intermediate frame: half the width, one bay. Tube bending limited to 0.6 fy, shear 0.4 fy. Boards and tubes as simple spans. Standard capacity: lowest of load chart, jack load and a Perry-Robertson tube bound at the lift height. Wind pressure 0.613 V²; tie force is the larger of wind on the tied area and {+(l.notional * 100).toFixed(2)} % of the vertical load. Braces carry the larger of end wind and {+(l.notional * 100).toFixed(2)} % of the vertical load.</p>
            <h3>Checks</h3>
            {checks}
          </> },
          { title: 'Bill of quantities', body: quantities },
        ]} />
      )}
    </>
  );
}
