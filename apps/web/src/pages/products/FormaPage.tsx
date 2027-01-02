import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../../components/layout/PageHeader';
import { FORMA_ART, FORMA_TAGLINE, useFormaFavicon } from './brand';
import { FormaDownloadDrawer } from './FormaDownloadDrawer';
import { chooseProject, chosenProject, useProjects } from './studio/docHooks';
import { Listbox } from '../../components/ui/Listbox';

const TOOLS = [
  ['design', 'Slab formwork', 'Outline and openings from DWG or DXF, or typed in. Plywood, joists, bearers, props and drop beams, optimised.'],
  ['walls', 'Walls and columns', 'Double-sided, single-sided and column formwork with CIRIA, DIN 18218, ACI 347 or a given concrete pressure.'],
  ['scaffold', 'Access scaffold', 'Standards, ledgers, boards, ties and base, with wind on the scaffold.'],
];

export default function FormaPage() {
  useFormaFavicon();
  const [downloading, setDownloading] = useState(false);
  const projects = useProjects();
  const [chosen, setChosen] = useState(chosenProject);
  return (
    <div>
      <PageHeader
        breadcrumbs={[{ label: 'Projects', to: '/projects' }, { label: 'FORMA' }]}
        title="FORMA"
        brand={<span className="inline-flex items-center gap-2"><img src={FORMA_ART.emblem} alt="" className="h-6 w-6" />FORMA</span>}
        subtitle={FORMA_TAGLINE}
        actions={<button type="button" className="btn-secondary" onClick={() => setDownloading(true)}>Download FORMA</button>}
      />
      <div className="space-y-4 p-4 sm:p-6">
        <div className="panel max-w-xl p-4">
          <label className="field-label" htmlFor="forma-project">Project</label>
          <Listbox id="forma-project" className="field-input" value={projects.some((p) => p.id === chosen) ? chosen : ''} onChange={(e) => { chooseProject(e.target.value); setChosen(e.target.value); }}>
            <option value="">No project</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Listbox>
          <p className="mt-2 text-xs text-ink-500">Its name, number and parties are filled into the design and its report.</p>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          {TOOLS.map(([path, title, text]) => (
            <Link key={path} to={path} className="panel panel-interactive flex flex-col gap-2 p-4">
              <h2 className="text-sm font-semibold">{title}</h2>
              <p className="text-xs text-ink-500">{text}</p>
              <span className="mt-auto pt-2 text-xs font-semibold text-blueprint">Open</span>
            </Link>
          ))}
        </div>
        <p className="text-xs text-ink-500 max-w-3xl">
          Each design gives DXF, Excel and a printable report, and every check reads PASS, REVIEW or FAIL. FORMA prepares a draft:
          it does not approve, release for construction or authorise erection. A qualified engineer must check every result,
          the material data and the code basis for the project.
        </p>
      </div>
      <FormaDownloadDrawer open={downloading} onClose={() => setDownloading(false)} />
    </div>
  );
}
