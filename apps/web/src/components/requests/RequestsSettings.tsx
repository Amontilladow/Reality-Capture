import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SignatureCard } from './SignatureUpload';
import { Listbox } from '../ui/Listbox';
import { apiErrorMessage } from '../../lib/api/client';
import { showToast } from '../../store/toast.store';
import { listProjects } from '../../lib/api/projects.api';
import { listUsers } from '../../lib/api/users.api';
import {
  getEmployeeProfile, getProjectDirectors, getRequestMeta, getRoleHolders, saveEmployeeProfile,
  setProjectDirectors, setRoleHolders, type EmployeeProfile,
} from '../../lib/api/requests.api';
import { projectKeys } from '../../lib/query-keys';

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
    <section className="space-y-4">
      <h2 className="text-lg font-medium text-ink-100">Employee details (HR)</h2>
      <p className="text-sm text-ink-500">These are printed on each person's request forms and copied when they submit.</p>
      <Listbox aria-label="Employee" className="field-input" value={userId} onChange={(e) => setUserId(e.target.value)}>
        <option value="">Choose an employee…</option>
        {(users.data ?? []).map((u) => <option key={u.id} value={u.id}>{u.firstName} {u.lastName} ({u.email})</option>)}
      </Listbox>
      {userId && (
        <div className="grid grid-cols-2 gap-4">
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
    <section className="space-y-4">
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
  const projects = useQuery({ queryKey: projectKeys.picker(), queryFn: () => listProjects({ perPage: 100 }) });
  const users = useQuery({ queryKey: ['requests', 'users'], queryFn: () => listUsers().then((r) => r.data) });
  const [projectId, setProjectId] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const cur = useQuery({ queryKey: ['requests', 'directors', projectId], queryFn: () => getProjectDirectors(projectId), enabled: !!projectId });
  useEffect(() => { if (cur.data) setPicked(cur.data.map((d) => d.userId)); }, [cur.data]);
  const save = useMutation({ mutationFn: () => setProjectDirectors(projectId, picked), onSuccess: () => showToast('Saved', 'success'), onError: (e) => showToast(apiErrorMessage(e), 'danger') });
  return (
    <section className="space-y-4">
      <h2 className="text-lg font-medium text-ink-100">Projects Director per project</h2>
      <p className="text-sm text-ink-500">Optional. When a project has a Projects Director, leave requests on that project include their approval between the department head and the operations manager.</p>
      <Listbox aria-label="Project" className="field-input" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
        <option value="">Choose a project…</option>
        {(projects.data?.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </Listbox>
      {projectId && (
        <>
          <div className="grid gap-2 sm:grid-cols-2 max-h-56 overflow-auto">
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
