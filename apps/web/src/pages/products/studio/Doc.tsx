// Project and document details, the title block every sheet carries, and the record of standard values.
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { listProjects } from '../../../lib/api/projects.api';
import type { Std } from '../../../lib/forma/standards';
import type { DocInfo, Edits } from '../../../lib/forma/types';
import { FIELDS, editedBy, filled, useCompany, useLogoUpload, useUserName } from './docHooks';

/** Choosing a project fills its number and parties; every field stays editable. */
export function DocPanel({ doc, onChange }: { doc?: DocInfo; onChange: (doc: DocInfo) => void }) {
  const company = useCompany();
  const upload = useLogoUpload();
  const [logoError, setLogoError] = useState('');
  const user = useUserName();
  const projects = useQuery({ queryKey: ['projects', 'forma'], queryFn: () => listProjects({ perPage: 200 }) }).data?.data ?? [];
  const shown = filled(doc);
  const pick = (id: string) => {
    const p = projects.find((x) => x.id === id);
    if (!p) return;
    onChange({
      ...shown, projectName: p.name, projectNumber: p.code ?? '', client: p.clientName ?? '', consultant: p.consultantName ?? '',
      pmc: p.pmcName ?? '', mainContractor: p.mainContractor ?? '', subcontractor: p.subcontractor ?? '',
    });
  };
  return (
    <details className="fm-group"><summary>Project and document</summary><div className="fm-fields">
      <label className="fm-field fm-wide"><span>Fill from an M4OS project</span>
        <select value={projects.find((p) => p.name === shown.projectName)?.id ?? ''} onChange={(e) => pick(e.target.value)}>
          <option value="">Choose a project</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <label className="fm-field fm-auto"><span>Company (from your account)</span><input readOnly value={company?.name ?? ''} /></label>
      <label className="fm-field fm-auto"><span>Prepared by (you)</span><input readOnly value={user} /></label>
      <div className="fm-field fm-wide fm-logo">
        <span>Company logo</span>
        {company?.logoUrl ? <img src={company.logoUrl} alt="Company logo" /> : <span className="fm-muted">None yet. Your super admin uploads it once for all reports.</span>}
        {upload && (
          <label className="fm-btn relative overflow-hidden">{company?.logoUrl ? 'Replace logo' : 'Upload logo'} (JPG or PNG, 2 MB)
            <input type="file" accept=".png,.jpg,.jpeg" className="sr-only" aria-label="Company logo file" onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              setLogoError('');
              upload(f).catch(() => setLogoError('The logo was not saved. Use a JPG or PNG of 2 MB or less.'));
            }} />
          </label>
        )}
        {logoError && <span role="alert">{logoError}</span>}
      </div>
      {FIELDS.map(([key, label]) => (
        <label key={key} className="fm-field"><span>{label}</span>
          <input type={key === 'date' ? 'date' : 'text'} value={shown[key] ?? ''} onChange={(e) => onChange({ ...shown, [key]: e.target.value })} />
        </label>
      ))}
    </div></details>
  );
}

export function TitleBlock({ doc, element }: { doc?: DocInfo; element: string }) {
  const company = useCompany();
  const d = filled(doc);
  const rows: [string, string | undefined, string, string | undefined][] = [
    ['Company', company?.name, 'Element', element],
    ['Project', d.projectName, 'Project no.', d.projectNumber],
    ['Document no.', d.documentNumber, 'Revision', d.revision],
    ['Client', d.client, 'Consultant', d.consultant],
    ['PMC', d.pmc, 'Main contractor', d.mainContractor],
    ['Subcontractor', d.subcontractor, 'Date', d.date],
  ];
  return (
    <table className="fm-title"><tbody>
      {rows.map(([a, b, c, e]) => <tr key={a}><th>{a}</th><td>{b}</td><th>{c}</th><td>{e}</td></tr>)}
    </tbody></table>
  );
}

/** The preparer's name is filled in; signatures and dates are always left blank. */
export function SignBlock({ doc }: { doc?: DocInfo }) {
  const user = useUserName();
  return (
    <table className="fm-sign"><thead><tr><th /><th>Name</th><th>Signature</th><th>Date</th></tr></thead><tbody>
      {[['Prepared by', user], ['Checked by', doc?.checkedBy], ['Approved by', doc?.approvedBy]].map(([role, name]) => (
        <tr key={role}><th>{role}</th><td>{name}</td><td /><td /></tr>
      ))}
    </tbody></table>
  );
}

export function StandardsTable({ rows, edits }: { rows: Std[]; edits?: Edits }) {
  return (
    <>
      <h3>Standard values</h3>
      <table><thead><tr><th>Value</th><th>Source</th><th>Standard</th><th>Used</th><th>Edited</th></tr></thead><tbody>
        {rows.map((s) => <tr key={s.key} className={s.value === s.standard ? undefined : 'fm-changed'}><td>{s.label}</td><td>{s.source}</td><td>{s.standard}</td><td>{s.value}</td><td>{editedBy(s, edits)}</td></tr>)}
      </tbody></table>
    </>
  );
}
