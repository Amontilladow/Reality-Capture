import { createPortal } from 'react-dom';
import type { Design } from '../../../lib/forma/design';
import { PROFILES } from '../../../lib/forma/profiles';
import { quantities } from '../../../lib/forma/quantities';
import type { Project } from '../../../lib/forma/types';
import { FORMA_ART } from '../brand';
import { PlanView, SectionView } from './PlanView';

/** Drawing sheet and calculation report on white pages. "Print" gives a vector PDF from the browser. */
export function Report({ project, design, onClose }: { project: Project; design: Design; onClose: () => void }) {
  const profile = PROFILES[project.profile];
  const { boq, cutting } = quantities(project, design);
  const mark = <p className="fm-nfc">NOT FOR CONSTRUCTION. Draft for engineering review; {design.overall}.</p>;
  const source = (c: { confirmed: boolean; source: string }) => (c.confirmed && c.source.trim() ? `confirmed: ${c.source}` : `UNCONFIRMED. ${c.source}`);
  const head = (title: string) => (
    <header className="fm-sheet-head">
      <img src={FORMA_ART.horizontalLight} alt="FORMA by M4OS" />
      <div><h2>{title}</h2><p>{project.name} · {new Date().toISOString().slice(0, 10)}</p></div>
    </header>
  );
  return createPortal(
    <div className="fm fm-report" role="dialog" aria-modal="true" aria-label="Drawing and calculation report">
      <div className="fm-report-bar">
        <button type="button" className="fm-btn fm-btn-primary" onClick={() => window.print()}>Print or save as PDF</button>
        <button type="button" className="fm-btn" onClick={onClose}>Close</button>
      </div>
      <section className="fm-sheet">
        {head('Formwork plan and typical section')}
        <PlanView project={project} design={design} layers={{ joists: true, bearers: true, ledgers: false, loads: false }} />
        <SectionView project={project} design={design} />
        <p>Dimensions in metres. Joists {design.option.joist.name} at {design.option.joistSpacing} m; bearers {design.option.bearer.name}; {design.props.length} props.</p>
        <table className="fm-sign"><tbody><tr><th>Designed</th><td /><th>Checked</th><td /><th>Approved</th><td /></tr></tbody></table>
        {mark}
      </section>
      <section className="fm-sheet">
        {head('Calculation report')}
        <h3>Design basis</h3>
        <p>{profile.title}. {profile.note} Basis {source(project.basis)}</p>
        <table><tbody>
          <tr><th>Slab</th><td>{(project.slab.thickness * 1000).toFixed(0)} mm, {design.area.toFixed(1)} m² net, soffit at {project.soffitHeight} m</td></tr>
          <tr><th>Loads (kN/m²)</th><td>concrete {design.loads.self.toFixed(2)} + formwork {design.loads.formwork.toFixed(2)} + service {design.loads.service.toFixed(2)}; design {design.loads.total.toFixed(2)}</td></tr>
          <tr><th>Plywood</th><td>{project.plywood.name}: M {project.plywood.M} kNm/m, V {project.plywood.Q} kN/m, EI {project.plywood.EI} kNm²/m. {source(project.plywood)}</td></tr>
          {[design.option.joist, design.option.bearer].map((m) => <tr key={m.id}><th>{m.name}</th><td>M {m.M.toFixed(2)} kNm, V {m.Q.toFixed(1)} kN, EI {m.EI.toFixed(1)} kNm². {source(m)}</td></tr>)}
          <tr><th>{project.props.name}</th><td>effective length {design.effectiveLength.toFixed(2)} m, allowable {design.capacity.toFixed(1)} kN. {source(project.props)}</td></tr>
          <tr><th>Heat</th><td>{project.hotClimate ? `reduction applied to plywood and timber (strength x ${profile.hot.strength}, stiffness x ${profile.hot.stiffness})` : 'no reduction'}</td></tr>
        </tbody></table>
        <h3>Method</h3>
        <p>Permissible stress. Members: M = wL²/{profile.twoSpan ? '8 (two-span pieces)' : '10 (continuous)'} and also checked as simple spans; deflection limited to span/{profile.deflRatioSecondary} (plywood, joists) and span/{profile.deflRatioMain} (bearers), not over {profile.deflMaxMm} mm. Prop loads: tributary area taken from a plan grid, times {profile.twoSpan ? '1.25' : '1.1'} for continuity. Standard capacity: lowest of load chart, jack load and a Perry-Robertson tube bound. Effective length: larger of the lift and {profile.cantileverFactor} x the free head length.{project.backProp && ` Back-propping: each floor below takes its available share of the pour (${project.backProp.source || "source not stated"}); prop load = load passed down x grid area.`}</p>
        <h3>Checks</h3>
        <table><thead><tr><th>Check</th><th>Result</th><th>Ratio</th><th>Detail</th></tr></thead><tbody>
          {design.checks.map((c, i) => <tr key={i}><td>{c.name}</td><td><b>{c.status}</b></td><td>{c.ratio?.toFixed(2) ?? ''}</td><td>{c.detail}</td></tr>)}
        </tbody></table>
        {mark}
      </section>
      <section className="fm-sheet">
        {head('Bill of quantities and cutting list')}
        <table><thead><tr><th>Item</th><th>Size</th><th>Quantity</th></tr></thead><tbody>{boq.map((l, i) => <tr key={i}><td>{l.item}</td><td>{l.size}</td><td>{l.quantity} {l.unit}</td></tr>)}</tbody></table>
        <h3>Cutting list</h3>
        <table><thead><tr><th>Member</th><th>Stock (m)</th><th>Cuts (m)</th><th>No.</th></tr></thead><tbody>{cutting.map((c, i) => <tr key={i}><td>{c.member}</td><td>{c.stock}</td><td>{c.cuts.map((v) => v.toFixed(2)).join(' + ')}</td><td>{c.count}</td></tr>)}</tbody></table>
        {mark}
      </section>
    </div>,
    document.body,
  );
}
