import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Modal } from '../ui/Modal';
import { Listbox } from '../ui/Listbox';
import { listProjects } from '../../lib/api/projects.api';
import { apiErrorMessage } from '../../lib/api/client';
import { showToast } from '../../store/toast.store';
import { SignatureCard } from './SignatureUpload';
import { RequestBrandHeader } from './RequestBrandHeader';
import { useAuthStore } from '../../store/auth.store';
import { createRequest, editRequest, getEmployeeProfile, getSignature, type RequestData, type RequestMeta, type RequestType } from '../../lib/api/requests.api';
import { projectKeys, requestKeys } from '../../lib/query-keys';

export const inclusiveDays = (from: string, to: string): number | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return null;
  const d = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  return Number.isFinite(d) && d >= 1 ? d : null;
};

// New request, or (with `existing`) editing one nobody has approved yet.
export function RequestForm({ type, meta, onClose, onCreated, existing }: {
  type: RequestType; meta: RequestMeta; onClose: () => void; onCreated: (id: string) => void;
  existing?: { id: string; data: RequestData; projectId: string | null };
}) {
  const user = useAuthStore((s) => s.user);
  const [data, setData] = useState<RequestData>(() => existing?.data ?? initial(type));
  const [projectId, setProjectId] = useState(existing?.projectId ?? '');
  const [error, setError] = useState('');
  const projects = useQuery({ queryKey: projectKeys.picker(), queryFn: () => listProjects({ perPage: 100 }) });
  const profile = useQuery({ queryKey: requestKeys.profile(user?.id), queryFn: () => getEmployeeProfile(user!.id), enabled: !!user?.id });
  const signature = useQuery({ queryKey: requestKeys.signature(), queryFn: getSignature });
  useEffect(() => setError(''), [data, projectId]);
  const set = (k: string, v: unknown) => setData((d) => ({ ...d, [k]: v }));
  // The IT form starts from what is already on file; the requester can correct it.
  useEffect(() => {
    if (type.kind !== 'it' || existing || !profile.isSuccess) return;
    setData((d) => ({
      ...d,
      employeeNo: d.employeeNo || profile.data?.employeeNo || '', email: d.email || user?.email || '',
      designation: d.designation || profile.data?.designation || '', mobile: d.mobile || profile.data?.mobile || '',
    }));
  }, [type.kind, existing, profile.isSuccess, profile.data, user?.email]);

  const save = useMutation({
    mutationFn: () => (existing ? editRequest(existing.id, data) : createRequest({ typeSlug: type.slug, projectId: projectId || null, data })),
    onSuccess: (r) => { showToast(existing ? 'Saved' : 'Request submitted', 'success'); onCreated(r.id); },
    onError: (e) => setError(apiErrorMessage(e)),
  });

  const requesterName = existing ? undefined : `${user?.firstName ?? ''} ${user?.lastName ?? ''}`.trim();
  const days = type.kind === 'leave' ? inclusiveDays(data.from ?? '', data.to ?? '') : null;
  const missingProfile = type.kind !== 'it' && profile.isSuccess && !profile.data?.employeeNo;
  const noSignature = signature.isSuccess && !signature.data;

  return (
    <Modal open onClose={onClose} title={existing ? `Edit ${type.name.toLowerCase()}` : type.name}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <RequestBrandHeader />
        <div data-testid="requester-block">
          <span className="field-label">Requested by</span>
          {(existing || requesterName)
            ? <input className="field-input" readOnly aria-label="Requested by" value={requesterName ?? `${user?.firstName ?? ''} ${user?.lastName ?? ''}`.trim()} />
            : <p role="alert" className="text-sm text-warning">Your profile has no name yet. Ask an administrator to add your first and last name before submitting a request.</p>}
        </div>
        {missingProfile && <p className="text-xs text-warning">Your employee details (number, designation, department) are not on file yet. HR fills them in under Requests, Settings. The form will print without them until then.</p>}
        {noSignature && <div className="border border-base-600 rounded-lg p-4"><SignatureCard compact /></div>}
        {!existing && (
          <label className="block"><span className="field-label">Project <span className="text-ink-500 font-normal">(optional, decides who approves)</span></span>
            <Listbox aria-label="Project" className="field-input" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">No project</option>
              {(projects.data?.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Listbox>
          </label>
        )}

        {type.kind === 'leave' && (
          <>
            <label className="block"><span className="field-label">Type of leave</span>
              <Listbox aria-label="Type of leave" className="field-input" value={data.leaveType ?? ''} onChange={(e) => set('leaveType', e.target.value)}>
                {meta.leaveTypes.map((t) => <option key={t} value={t}>{t[0].toUpperCase() + t.slice(1)}</option>)}
              </Listbox>
            </label>
            <div className="grid grid-cols-2 gap-4">
              <label className="block"><span className="field-label">Leave from</span><input type="date" className="field-input" value={data.from ?? ''} onChange={(e) => set('from', e.target.value)} /></label>
              <label className="block"><span className="field-label">Leave to</span><input type="date" className="field-input" value={data.to ?? ''} min={data.from ?? ''} onChange={(e) => set('to', e.target.value)} /></label>
            </div>
            <p className="text-sm text-ink-300">Total days: <strong>{days ?? '—'}</strong> <span className="text-ink-500">(both days counted)</span></p>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!data.replacementRequired} onChange={(e) => set('replacementRequired', e.target.checked)} /> Replacement required</label>
            {data.replacementRequired && <label className="block"><span className="field-label">Name of replacement</span><input className="field-input" maxLength={150} value={data.replacementName ?? ''} onChange={(e) => set('replacementName', e.target.value)} /></label>}
            <div className="grid grid-cols-2 gap-4">
              <label className="block"><span className="field-label">Contact number while away</span><input className="field-input" maxLength={60} value={data.overseasContact ?? ''} onChange={(e) => set('overseasContact', e.target.value)} /></label>
              <label className="block"><span className="field-label">Email</span><input type="email" className="field-input" maxLength={255} value={data.overseasEmail ?? ''} onChange={(e) => set('overseasEmail', e.target.value)} /></label>
            </div>
            <label className="block"><span className="field-label">Overseas address</span><input className="field-input" maxLength={300} value={data.overseasAddress ?? ''} onChange={(e) => set('overseasAddress', e.target.value)} /></label>
            <label className="block"><span className="field-label">Remarks</span><textarea className="field-input" rows={2} maxLength={1000} value={data.remarks ?? ''} onChange={(e) => set('remarks', e.target.value)} /></label>
          </>
        )}

        {type.kind === 'it' && <ItFields data={data} set={set} meta={meta} />}

        {/* A generic type's values are keyed by the admin's field keys, so they read as unknown: text, select and date hold strings, number holds a number or ''. */}
        {type.kind === 'generic' && type.fields.map((f) => (
          <label key={f.key} className="block">
            <span className="field-label">{f.label}{f.required ? ' *' : ''}</span>
            {f.type === 'textarea' ? <textarea className="field-input" rows={3} value={(data[f.key] as string | null | undefined) ?? ''} onChange={(e) => set(f.key, e.target.value)} />
              : f.type === 'select' ? <Listbox aria-label={f.label} className="field-input" value={(data[f.key] as string | null | undefined) ?? ''} onChange={(e) => set(f.key, e.target.value)}><option value="">Choose…</option>{(f.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}</Listbox>
              : f.type === 'checkbox' ? <input type="checkbox" checked={!!data[f.key]} onChange={(e) => set(f.key, e.target.checked)} />
              : <input className="field-input" type={f.type === 'date' ? 'date' : f.type === 'number' ? 'number' : 'text'} value={(data[f.key] as string | number | null | undefined) ?? ''} onChange={(e) => set(f.key, f.type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value)} />}
          </label>
        ))}

        {error && <p role="alert" className="field-error">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={save.isPending || (!existing && !requesterName)}>{save.isPending ? 'Saving…' : existing ? 'Save' : 'Submit request'}</button>
        </div>
      </form>
    </Modal>
  );
}

function ItFields({ data, set, meta }: { data: RequestData; set: (k: string, v: unknown) => void; meta: RequestMeta }) {
  const items: string[] = data.items ?? [];
  const toggle = (k: string) => set('items', items.includes(k) ? items.filter((i) => i !== k) : [...items, k]);
  const group = (g: 'software' | 'hardware') => Object.entries(meta.itItems).filter(([, v]) => v.group === g);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-ink-300">Quick start:</span>
        {Object.entries(meta.itBundles).map(([k, b]) => (
          <button key={k} type="button" className="btn-secondary" onClick={() => { set('items', [...b.items]); set('reason', b.label); }}>{b.label}</button>
        ))}
        <span className="text-xs text-ink-500">You can still tick or untick anything below.</span>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block"><span className="field-label">Employee number</span><input className="field-input" required maxLength={40} value={data.employeeNo ?? ''} onChange={(e) => set('employeeNo', e.target.value)} /></label>
        <label className="block"><span className="field-label">Email</span><input type="email" className="field-input" required maxLength={255} value={data.email ?? ''} onChange={(e) => set('email', e.target.value)} /></label>
        <label className="block"><span className="field-label">Designation</span><input className="field-input" maxLength={120} value={data.designation ?? ''} onChange={(e) => set('designation', e.target.value)} /></label>
        <label className="block"><span className="field-label">Mobile number</span><input className="field-input" maxLength={50} value={data.mobile ?? ''} onChange={(e) => set('mobile', e.target.value)} /></label>
      </div>
      <label className="block"><span className="field-label">Reason for the request</span><input className="field-input" maxLength={200} value={data.reason ?? ''} onChange={(e) => set('reason', e.target.value)} placeholder="e.g. New joiner" /></label>
      <fieldset>
        <legend className="field-label">Responsible team <span className="text-ink-500 font-normal">(the discipline, not the site)</span></legend>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Responsible team">
          {Object.entries(meta.teams ?? {}).map(([k, label]) => (
            <ChoiceCard key={k} type="radio" name="team" checked={data.team === k} onChange={() => set('team', k)} label={label} icon={k === 'civil' ? <CivilIcon /> : <MepIcon />} />
          ))}
        </div>
      </fieldset>
      {(['software', 'hardware'] as const).map((g) => (
        <fieldset key={g}>
          <legend className="field-label">{g === 'software' ? 'Software issues' : 'Hardware and networking issues'}</legend>
          {g === 'hardware' && (
            <div className="grid grid-cols-2 gap-2 mb-4" aria-label="Computer">
              <ChoiceCard type="checkbox" checked={items.includes('desktop_pc')} onChange={() => toggle('desktop_pc')} label="Desktop PC" hint="Fixed workstation" icon={<DesktopIcon />} />
              <ChoiceCard type="checkbox" checked={items.includes('laptop')} onChange={() => toggle('laptop')} label="Laptop" hint="Portable" icon={<LaptopIcon />} />
            </div>
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            {group(g).filter(([k, v]) => !SEPARATE.includes(k) && (!v.legacy || items.includes(k))).map(([k, v]) => <label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={items.includes(k)} onChange={() => toggle(k)} /> {v.label}{v.legacy ? ' (old option, replace with Desktop PC or Laptop)' : ''}</label>)}
          </div>
          {items.includes(g === 'software' ? 'other_software' : 'other_hardware') && (
            <input className="field-input mt-2" maxLength={300} aria-label="Other, be specific" placeholder="Other (be specific)" value={data[g === 'software' ? 'otherSoftware' : 'otherHardware'] ?? ''} onChange={(e) => set(g === 'software' ? 'otherSoftware' : 'otherHardware', e.target.value)} />
          )}
          <textarea className="field-input mt-2" rows={2} maxLength={1000} aria-label={`${g} purpose`} placeholder="Purpose" value={data[g === 'software' ? 'softwarePurpose' : 'hardwarePurpose'] ?? ''} onChange={(e) => set(g === 'software' ? 'softwarePurpose' : 'hardwarePurpose', e.target.value)} />
        </fieldset>
      ))}
    </>
  );
}

function initial(type: RequestType): RequestData {
  if (type.kind === 'leave') return { leaveType: 'annual', from: '', to: '', replacementRequired: false };
  if (type.kind === 'it') return { items: [], reason: '', team: '', employeeNo: '', email: '', designation: '', mobile: '' };
  return {};
}

const SEPARATE = ['desktop_pc', 'laptop'];

/** A large selectable card: the native input stays in the DOM (keyboard and screen readers), the card shows the state. */
function ChoiceCard({ type, name, checked, onChange, label, hint, icon }: { type: 'checkbox' | 'radio'; name?: string; checked: boolean; onChange: () => void; label: string; hint?: string; icon: React.ReactNode }) {
  return (
    <label className={`relative flex items-center gap-4 rounded-lg border p-4 cursor-pointer min-h-[4.5rem] focus-within:ring-2 focus-within:ring-blueprint ${checked ? 'border-blueprint bg-blueprint/10' : 'border-base-600 hover:bg-base-700'}`}>
      <input type={type} name={name} checked={checked} onChange={onChange} className="sr-only" />
      <span className="shrink-0 text-ink-100" aria-hidden="true">{icon}</span>
      <span className="min-w-0"><span className="block text-sm font-medium text-ink-100">{label}</span>{hint && <span className="block text-xs text-ink-500">{hint}</span>}</span>
      <span aria-hidden="true" className={`ml-auto h-5 w-5 shrink-0 rounded-full border flex items-center justify-center text-xs ${checked ? 'border-blueprint bg-blueprint text-base-950' : 'border-base-600'}`}>{checked ? '✓' : ''}</span>
    </label>
  );
}

const svg = { width: 32, height: 32, viewBox: '0 0 32 32', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
const DesktopIcon = () => <svg {...svg}><rect x="4" y="5" width="24" height="16" rx="2" /><path d="M12 27h8M16 21v6" /></svg>;
const LaptopIcon = () => <svg {...svg}><rect x="7" y="7" width="18" height="12" rx="1.5" /><path d="M3 24h26l-2-5H5z" /></svg>;
const CivilIcon = () => <svg {...svg}><path d="M4 27h24M7 27V14l9-8 9 8v13M13 27v-7h6v7" /></svg>;
const MepIcon = () => <svg {...svg}><circle cx="16" cy="16" r="4" /><path d="M16 4v5M16 23v5M4 16h5M23 16h5M7.5 7.5l3.5 3.5M21 21l3.5 3.5M24.5 7.5L21 11M11 21l-3.5 3.5" /></svg>;
