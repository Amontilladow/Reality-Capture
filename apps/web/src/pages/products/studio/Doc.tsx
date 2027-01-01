// Project and document details, the title block every sheet carries, and the record of standard values.
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { listProjects } from '../../../lib/api/projects.api';
import type { Std } from '../../../lib/forma/standards';
import type { Confirmable, DocInfo, Edits, Party } from '../../../lib/forma/types';
import { FIELDS, FILE_ACCEPT, PARTIES, editedBy, filled, openSupport, uploadSupport, useCompany, useLogoUpload, useSupportImage, useUserName, type TextField } from './docHooks';

export function UploadButton({ text, label, accept, upload }: { text: string; label: string; accept: string; upload: (file: File) => Promise<void> }) {
  const [state, setState] = useState<'' | 'busy' | 'failed'>('');
  return (
    <>
      <label className="fm-btn relative overflow-hidden">{state === 'busy' ? 'Uploading...' : text}
        <input type="file" accept={accept} className="sr-only" aria-label={label} disabled={state === 'busy'} onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          setState('busy');
          upload(f).then(() => setState(''), () => setState('failed'));
        }} />
      </label>
      {state === 'failed' && <span role="alert" className="text-sm">Not saved. Check the file type and size, then try again.</span>}
    </>
  );
}

/** The document behind a block of values: upload, open or remove. Adding or removing one asks for confirmation again. */
export function Attachment({ value, onChange, what }: { value: Confirmable; onChange: (v: Confirmable) => void; what: string }) {
  const [failed, setFailed] = useState(false);
  const { file } = value;
  return (
    <div className="fm-file fm-wide">
      {file && <span>{file.name}</span>}
      <UploadButton text={file ? 'Replace file' : 'Upload document'} label={`Upload document for ${what}`} accept={FILE_ACCEPT}
        upload={async (f) => { const saved = await uploadSupport(f); onChange({ ...value, confirmed: false, source: value.source.trim() && value.source !== value.file?.name ? value.source : saved.name, file: saved }); }} />
      {file && <button type="button" className="fm-btn" onClick={() => openSupport(file).catch(() => setFailed(true))}>Open</button>}
      {file && <button type="button" className="fm-btn" onClick={() => onChange({ ...value, confirmed: false, file: undefined })}>Remove file</button>}
      {failed && <span role="alert" className="text-sm">The file could not be opened.</span>}
    </div>
  );
}

const IMAGES = '.png,.jpg,.jpeg';

const withLogo = (doc: DocInfo | undefined, party: Party, file?: { key: string; name: string }): DocInfo => ({ ...doc, logos: { ...doc?.logos, [party]: file } });

const uploadLogo = (doc: DocInfo | undefined, party: Party, onChange: (doc: DocInfo) => void) => async (f: File) => {
  if (!/\.(png|jpe?g)$/i.test(f.name) || f.size > 2 * 1024 * 1024) throw new Error('A logo is a JPG or PNG of 2 MB or less.');
  onChange(withLogo(doc, party, await uploadSupport(f)));
};

/** The space kept on every sheet for the other parties' logos. */
function PartyLogo({ doc, party, label }: { doc?: DocInfo; party: Party; label: string }) {
  const src = useSupportImage(doc?.logos?.[party]);
  return <div className="fm-party">{src ? <img src={src} alt={`${label} logo`} /> : <span>{label} logo</span>}</div>;
}

export function PartyLogos({ doc }: { doc?: DocInfo }) {
  return <div className="fm-parties">{PARTIES.map(([party, label]) => <PartyLogo key={party} doc={doc} party={party} label={label} />)}</div>;
}

const NEEDED: [TextField, string][] = [['projectName', 'project name'], ['projectNumber', 'project number'], ['client', 'client'], ['consultant', 'consultant'], ['checkedBy', 'checker']];

export type Block = [label: string, value: Confirmable, onChange: (v: Confirmable) => void];

/** Everything still missing before the design can be reviewed, with the upload beside it. */
export function Missing({ doc, blocks, onDoc }: { doc?: DocInfo; blocks: Block[]; onDoc: (doc: DocInfo) => void }) {
  const company = useCompany();
  const logo = useLogoUpload();
  const open = blocks.filter(([, v]) => !v.confirmed || !v.file);
  const fields = NEEDED.filter(([k]) => !doc?.[k]?.trim()).map(([, label]) => label);
  const noLogo = !!company && !company.logoUrl;
  const parties = PARTIES.filter(([party]) => !doc?.logos?.[party]);
  const count = open.length + parties.length + (fields.length ? 1 : 0) + (noLogo ? 1 : 0);
  return (
    <details className="fm-group" open><summary>Missing items ({count})</summary><div className="fm-fields">
      {!count && <p className="text-sm fm-wide">Nothing missing. An engineer still has to check and sign.</p>}
      {noLogo && (
        <div className="fm-missing fm-wide"><strong>Company logo</strong>
          {logo ? <UploadButton text="Upload logo" label="Upload the missing logo" accept=".png,.jpg,.jpeg" upload={logo} /> : <span className="fm-muted text-sm">Ask your super admin to upload it.</span>}
        </div>
      )}
      {parties.map(([party, label]) => (
        <div key={party} className="fm-missing fm-wide"><strong>{label} logo</strong>
          <UploadButton text="Upload logo" label={`Upload the ${label} logo`} accept={IMAGES} upload={uploadLogo(doc, party, onDoc)} />
        </div>
      ))}
      {fields.length > 0 && <div className="fm-missing fm-wide"><strong>Report details</strong><span className="fm-muted text-sm">Fill in under Project and document: {fields.join(', ')}.</span></div>}
      {open.map(([label, value, onChange]) => (
        <div key={label} className="fm-missing fm-wide"><strong>{label}</strong>
          <span className="fm-muted text-sm">{[!value.file && 'no document', !value.confirmed && 'not confirmed'].filter(Boolean).join(', ')}</span>
          <Attachment value={value} onChange={onChange} what={label} />
        </div>
      ))}
    </div></details>
  );
}

/** Choosing a project fills its number and parties; every field stays editable. */
export function DocPanel({ doc, onChange }: { doc?: DocInfo; onChange: (doc: DocInfo) => void }) {
  const company = useCompany();
  const upload = useLogoUpload();
  const user = useUserName();
  const projects = useQuery({ queryKey: ['projects', 'forma'], queryFn: () => listProjects({ perPage: 200 }) }).data?.data ?? [];
  const shown = filled(doc);
  const pick = (id: string) => {
    const p = projects.find((x) => x.id === id);
    if (!p) return;
    onChange({
      // Another project has other parties, so their logos are not carried over.
      ...shown, logos: p.name === shown.projectName ? shown.logos : undefined, projectName: p.name, projectNumber: p.code ?? '', client: p.clientName ?? '', consultant: p.consultantName ?? '',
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
        {upload && <UploadButton text={`${company?.logoUrl ? 'Replace logo' : 'Upload logo'} (JPG or PNG, 2 MB)`} label="Company logo file" accept=".png,.jpg,.jpeg" upload={upload} />}
      </div>
      {PARTIES.map(([party, label]) => (
        <div key={party} className="fm-field fm-wide fm-logo">
          <span>{label} logo (JPG or PNG, 2 MB)</span>
          <div className="fm-file">
            {shown.logos?.[party] && <span>{shown.logos[party]!.name}</span>}
            <UploadButton text={shown.logos?.[party] ? 'Replace' : 'Upload'} label={`${label} logo file`} accept={IMAGES} upload={uploadLogo(shown, party, onChange)} />
            {shown.logos?.[party] && <button type="button" className="fm-btn" onClick={() => onChange(withLogo(shown, party))}>Remove</button>}
          </div>
        </div>
      ))}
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
