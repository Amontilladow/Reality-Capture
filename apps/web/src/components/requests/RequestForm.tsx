import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Modal } from '../ui/Modal';
import { Listbox } from '../ui/Listbox';
import { listProjects } from '../../lib/projects.api';
import { apiErrorMessage } from '../../lib/api';
import { showToast } from '../../store/toast.store';
import { useAuthStore } from '../../store/auth.store';
import { createRequest, editRequest, getEmployeeProfile, getSignature, type RequestMeta, type RequestType } from '../../lib/requests.api';
import type { Loose } from '../../lib/requests.api';

export const inclusiveDays = (from: string, to: string): number | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return null;
  const d = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  return Number.isFinite(d) && d >= 1 ? d : null;
};

// New request, or (with `existing`) editing one nobody has approved yet.
export function RequestForm({ type, meta, onClose, onCreated, existing }: {
  type: RequestType; meta: RequestMeta; onClose: () => void; onCreated: (id: string) => void;
  existing?: { id: string; data: Loose; projectId: string | null };
}) {
  const user = useAuthStore((s) => s.user);
  const [data, setData] = useState<Loose>(() => existing?.data ?? initial(type));
  const [projectId, setProjectId] = useState(existing?.projectId ?? '');
  const [error, setError] = useState('');
  const projects = useQuery({ queryKey: ['projects', 'picker'], queryFn: () => listProjects({ perPage: 100 }) });
  const profile = useQuery({ queryKey: ['requests', 'profile', user?.id], queryFn: () => getEmployeeProfile(user!.id), enabled: !!user?.id });
  const signature = useQuery({ queryKey: ['requests', 'signature'], queryFn: getSignature });
  useEffect(() => setError(''), [data, projectId]);
  const set = (k: string, v: unknown) => setData((d) => ({ ...d, [k]: v }));

  const save = useMutation({
    mutationFn: () => (existing ? editRequest(existing.id, data) : createRequest({ typeSlug: type.slug, projectId: projectId || null, data })),
    onSuccess: (r) => { showToast(existing ? 'Saved' : 'Request submitted', 'success'); onCreated(r.id); },
    onError: (e) => setError(apiErrorMessage(e)),
  });

  const days = type.kind === 'leave' ? inclusiveDays(data.from ?? '', data.to ?? '') : null;
  const missingProfile = profile.isSuccess && !profile.data?.employeeNo;
  const noSignature = signature.isSuccess && !signature.data;

  return (
    <Modal open onClose={onClose} title={existing ? `Edit ${type.name.toLowerCase()}` : type.name}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {missingProfile && <p className="text-xs text-warning">Your employee details (number, designation, department) are not on file yet. HR fills them in under Requests, Settings. The form will print without them until then.</p>}
        {noSignature && <p className="text-xs text-warning">You have not saved a signature image yet (Requests, Settings). Without one, the printed form has an empty signature box.</p>}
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
              <Listbox aria-label="Type of leave" className="field-input" value={data.leaveType} onChange={(e) => set('leaveType', e.target.value)}>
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

        {type.kind === 'generic' && type.fields.map((f) => (
          <label key={f.key} className="block">
            <span className="field-label">{f.label}{f.required ? ' *' : ''}</span>
            {f.type === 'textarea' ? <textarea className="field-input" rows={3} value={data[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)} />
              : f.type === 'select' ? <Listbox aria-label={f.label} className="field-input" value={data[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)}><option value="">Choose…</option>{(f.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}</Listbox>
              : f.type === 'checkbox' ? <input type="checkbox" checked={!!data[f.key]} onChange={(e) => set(f.key, e.target.checked)} />
              : <input className="field-input" type={f.type === 'date' ? 'date' : f.type === 'number' ? 'number' : 'text'} value={data[f.key] ?? ''} onChange={(e) => set(f.key, f.type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value)} />}
          </label>
        ))}

        {error && <p role="alert" className="field-error">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={save.isPending}>{save.isPending ? 'Saving…' : existing ? 'Save' : 'Submit request'}</button>
        </div>
      </form>
    </Modal>
  );
}

function ItFields({ data, set, meta }: { data: Loose; set: (k: string, v: unknown) => void; meta: RequestMeta }) {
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
      <label className="block"><span className="field-label">Reason for the request</span><input className="field-input" maxLength={200} value={data.reason ?? ''} onChange={(e) => set('reason', e.target.value)} placeholder="e.g. New joiner" /></label>
      {(['software', 'hardware'] as const).map((g) => (
        <fieldset key={g}>
          <legend className="field-label">{g === 'software' ? 'Software issues' : 'Hardware and networking issues'}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {group(g).map(([k, v]) => <label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={items.includes(k)} onChange={() => toggle(k)} /> {v.label}</label>)}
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

function initial(type: RequestType): Loose {
  if (type.kind === 'leave') return { leaveType: 'annual', from: '', to: '', replacementRequired: false };
  if (type.kind === 'it') return { items: [], reason: '' };
  return {};
}
