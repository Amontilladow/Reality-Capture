import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Listbox } from '../ui/Listbox';
import { apiErrorMessage } from '../../lib/api';
import { showToast } from '../../store/toast.store';
import { listProjects } from '../../lib/projects.api';
import { listUsers } from '../../lib/users.api';
import {
  getEmployeeProfile, getProjectDirectors, getRequestMeta, getRoleHolders, getSignature, removeSignature, saveEmployeeProfile, saveSignature,
  setProjectDirectors, setRoleHolders, type EmployeeProfile,
} from '../../lib/requests.api';

export function RequestsSettings({ isAdmin }: { isAdmin: boolean }) {
  const meta = useQuery({ queryKey: ['requests', 'meta'], queryFn: getRequestMeta });
  const isHr = isAdmin || (meta.data?.myRoles ?? []).some((r) => r === 'hr_manager' || r === 'hr_admin_manager');
  return (
    <div className="space-y-8 max-w-3xl">
      <SignatureCard />
      {isHr && <EmployeeProfiles />}
      {isAdmin && <RoleHolders />}
      {isAdmin && <ProjectDirectors />}
    </div>
  );
}

// The signature is shrunk in the browser so it stays small; it is placed on a form only when its owner approves.
async function toSignatureDataUrl(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  for (const [w, h] of [[500, 180], [380, 140], [280, 100]]) {
    const scale = Math.min(w / bmp.width, h / bmp.height, 1);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * scale)); c.height = Math.max(1, Math.round(bmp.height * scale));
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/png');
    if ((url.length * 3) / 4 < 68 * 1024) return url;
  }
  throw new Error('The image is too detailed. Use a signature on a plain white or transparent background.');
}

function SignatureCard() {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const sig = useQuery({ queryKey: ['requests', 'signature'], queryFn: getSignature });
  const save = useMutation({
    mutationFn: async (f: File) => saveSignature(await toSignatureDataUrl(f)),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['requests', 'signature'] }); showToast('Signature saved', 'success'); setError(''); },
    onError: (e) => setError(e instanceof Error && !('response' in e) ? e.message : apiErrorMessage(e)),
  });
  const remove = useMutation({ mutationFn: removeSignature, onSuccess: () => { void qc.invalidateQueries({ queryKey: ['requests', 'signature'] }); showToast('Signature removed', 'success'); } });
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-medium text-ink-100">My signature</h2>
      <p className="text-sm text-ink-500">Upload a picture of your signature (PNG or JPG, ideally on a plain background). It is placed on a request form only when you submit or approve it, and no one else can use it.</p>
      {sig.data && <img src={sig.data.dataUrl} alt="Your saved signature" className="h-20 bg-white rounded border border-base-600 p-2" />}
      <div className="flex gap-2">
        <input ref={input} type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) save.mutate(f); e.target.value = ''; }} />
        <button className="btn-secondary" disabled={save.isPending} onClick={() => input.current?.click()}>{sig.data ? 'Replace signature' : 'Upload signature'}</button>
        {sig.data && <button className="btn-ghost text-danger" onClick={() => remove.mutate()}>Remove</button>}
      </div>
      {error && <p role="alert" className="field-error">{error}</p>}
    </section>
  );
}

function EmployeeProfiles() {
  const users = useQuery({ queryKey: ['requests', 'users'], queryFn: () => listUsers().then((r) => r.data) });
  const [userId, setUserId] = useState('');
  const [form, setForm] = useState<Partial<EmployeeProfile>>({});
  const [error, setError] = useState('');
  const profile = useQuery({ queryKey: ['requests', 'profile', userId], queryFn: () => getEmployeeProfile(userId), enabled: !!userId });
  useEffect(() => { if (profile.isSuccess) setForm(profile.data ?? {}); }, [profile.data, profile.isSuccess]);
  const save = useMutation({
    mutationFn: () => saveEmployeeProfile(userId, { employeeNo: form.employeeNo ?? '', designation: form.designation ?? '', department: form.department ?? '', trade: form.trade ?? '', joinDate: form.joinDate ?? '', mobile: form.mobile ?? '' } as never),
    onSuccess: () => { showToast('Employee details saved', 'success'); setError(''); },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  const f = (k: keyof EmployeeProfile, label: string, type = 'text') => (
    <label className="block"><span className="field-label">{label}</span><input type={type} className="field-input" value={(form[k] as string) ?? ''} onChange={(e) => setForm((s) => ({ ...s, [k]: e.target.value }))} /></label>
  );
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-medium text-ink-100">Employee details (HR)</h2>
      <p className="text-sm text-ink-500">These are printed on each person's request forms and copied when they submit.</p>
      <Listbox aria-label="Employee" className="field-input" value={userId} onChange={(e) => setUserId(e.target.value)}>
        <option value="">Choose an employee…</option>
        {(users.data ?? []).map((u) => <option key={u.id} value={u.id}>{u.firstName} {u.lastName} ({u.email})</option>)}
      </Listbox>
      {userId && (
        <div className="grid grid-cols-2 gap-3">
          {f('employeeNo', 'Employee no.')}{f('designation', 'Designation')}{f('department', 'Department')}{f('trade', 'Trade')}{f('joinDate', 'Join date', 'date')}{f('mobile', 'Mobile')}
          <div className="col-span-2 flex justify-end"><button className="btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>Save</button></div>
        </div>
      )}
      {error && <p role="alert" className="field-error">{error}</p>}
    </section>
  );
}

function RoleHolders() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['requests', 'roles'], queryFn: getRoleHolders });
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  useEffect(() => {
    if (!q.data) return;
    const d: Record<string, string> = {};
    for (const k of Object.keys(q.data.roles)) d[k] = q.data.holders.filter((h) => h.roleKey === k).map((h) => h.email).join(', ');
    setDraft(d);
  }, [q.data]);
  const save = useMutation({
    mutationFn: (k: string) => setRoleHolders(k, draft[k].split(/[,\s;]+/).filter(Boolean)),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['requests', 'roles'] }); showToast('Saved', 'success'); setError(''); },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  if (!q.data) return null;
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-medium text-ink-100">Who approves what</h2>
      <p className="text-sm text-ink-500">Enter the email of each role holder. A person can be named before their account exists; they see the requests as soon as they sign in with that email.</p>
      {Object.entries(q.data.roles).map(([k, label]) => {
        const missing = q.data.holders.filter((h) => h.roleKey === k && !h.userId);
        return (
          <div key={k} className="flex flex-wrap items-end gap-2">
            <label className="block flex-1 min-w-[16rem]"><span className="field-label">{label}</span>
              <input className="field-input" value={draft[k] ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))} placeholder="name@company.com" /></label>
            <button className="btn-secondary" disabled={save.isPending} onClick={() => save.mutate(k)}>Save</button>
            {missing.length > 0 && <span className="basis-full text-xs text-warning">No account yet for {missing.map((m) => m.email).join(', ')}</span>}
          </div>
        );
      })}
      {error && <p role="alert" className="field-error">{error}</p>}
    </section>
  );
}

function ProjectDirectors() {
  const projects = useQuery({ queryKey: ['projects', 'picker'], queryFn: () => listProjects({ perPage: 100 }) });
  const users = useQuery({ queryKey: ['requests', 'users'], queryFn: () => listUsers().then((r) => r.data) });
  const [projectId, setProjectId] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const cur = useQuery({ queryKey: ['requests', 'directors', projectId], queryFn: () => getProjectDirectors(projectId), enabled: !!projectId });
  useEffect(() => { if (cur.data) setPicked(cur.data.map((d) => d.userId)); }, [cur.data]);
  const save = useMutation({ mutationFn: () => setProjectDirectors(projectId, picked), onSuccess: () => showToast('Saved', 'success'), onError: (e) => showToast(apiErrorMessage(e), 'danger') });
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-medium text-ink-100">Projects Director per project</h2>
      <p className="text-sm text-ink-500">Optional. When a project has a Projects Director, leave requests on that project include their approval between the department head and the operations manager.</p>
      <Listbox aria-label="Project" className="field-input" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
        <option value="">Choose a project…</option>
        {(projects.data?.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </Listbox>
      {projectId && (
        <>
          <div className="grid gap-1 sm:grid-cols-2 max-h-56 overflow-auto">
            {(users.data ?? []).map((u) => (
              <label key={u.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={picked.includes(u.id)} onChange={() => setPicked((p) => (p.includes(u.id) ? p.filter((x) => x !== u.id) : [...p, u.id]))} /> {u.firstName} {u.lastName}</label>
            ))}
          </div>
          <button className="btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>Save</button>
        </>
      )}
    </section>
  );
}
