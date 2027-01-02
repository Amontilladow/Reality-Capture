import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../../components/layout/PageHeader';
import { Input } from '../../components/ui/Field';
import { Button } from '../../components/ui/Button';
import { Alert } from '../../components/ui/Alert';
import { apiErrorMessage } from '../../lib/api/client';
import { confirmDialog } from '../../store/confirm.store';
import {
  createPlatformCompany, listPlatformCompanies, reactivatePlatformCompany, regeneratePlatformCompanyCode, reinvitePlatformSuperAdmin,
  suspendPlatformCompany, type CreatedPlatformCompany, type PlatformCompany,
} from '../../lib/api/platform-companies.api';
import { Listbox } from '../../components/ui/Listbox';

const PLANS = ['enterprise', 'business', 'professional', 'starter', 'trial'];
const signupLink = (code: string) => `${window.location.origin}/signup?code=${code}`;
const day = (iso: string | null) => (iso && new Date(iso).getFullYear() < 2090 ? new Date(iso).toLocaleDateString() : 'No renewal date');

// The Platform Owner's console: the companies on the platform as customers. It shows who they are, their plan and
// renewal, how many people and projects they have, and lets the owner switch a company off or on. It shows nothing
// from inside a company. Only the verified owner can load it; the API answers 404 to anyone else.
export default function PlatformCompaniesPage() {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [plan, setPlan] = useState('enterprise');
  const [renewal, setRenewal] = useState('');
  const [created, setCreated] = useState<CreatedPlatformCompany | null>(null);
  const [note, setNote] = useState('');
  const list = useQuery({ queryKey: ['platform-companies'], queryFn: listPlatformCompanies });
  const refresh = () => qc.invalidateQueries({ queryKey: ['platform-companies'] });

  const create = useMutation({
    mutationFn: () => createPlatformCompany({ companyName: name.trim(), superAdminEmail: email.trim(), planTier: plan, ...(renewal ? { renewalDate: new Date(renewal).toISOString() } : {}) }),
    onSuccess: (c) => { setCreated(c); setName(''); setEmail(''); setRenewal(''); return refresh(); },
  });
  const act = useMutation({
    mutationFn: (run: () => Promise<unknown>) => run(),
    onSuccess: () => refresh(),
  });

  async function toggle(c: PlatformCompany) {
    const message = c.isActive
      ? `Suspend "${c.name}"? Everyone in it is blocked at once. Nothing is deleted and you can switch it back on.`
      : `Switch "${c.name}" back on?`;
    if (await confirmDialog({ message, tone: c.isActive ? 'danger' : 'default' })) act.mutate(() => (c.isActive ? suspendPlatformCompany(c.id) : reactivatePlatformCompany(c.id)));
  }
  async function newCode(c: PlatformCompany) {
    if (await confirmDialog({ message: `Replace the code for "${c.name}"? The old code and every link built on it stop working.`, tone: 'danger' })) act.mutate(() => regeneratePlatformCompanyCode(c.id));
  }
  async function reinvite(c: PlatformCompany) {
    const r = await reinvitePlatformSuperAdmin(c.id).catch((e) => { setNote(apiErrorMessage(e)); return null; });
    if (r) setNote(r.invitationSent ? `A new invitation was emailed to ${r.superAdminEmail}.` : `Email could not be sent. Give ${r.superAdminEmail} this link (valid 7 days): ${r.invitationLink}`);
  }

  return (
    <div>
      <PageHeader title="Companies" subtitle="Create companies and see who is on the platform. Company data is never shown here." />
      <div className="px-4 sm:px-6 py-6 space-y-8 max-w-5xl">
        <section className="space-y-4">
          <h2 className="text-sm font-semibold text-ink-100">New company</h2>
          <form className="grid grid-cols-1 md:grid-cols-2 gap-4" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
            <Input label="Company name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. M4 Contracting" />
            <Input label="First super admin’s email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="admin@company.com" hint="They get an invitation and approve everyone else" />
            <label className="block text-sm text-ink-300">Plan
              <Listbox aria-label="Plan" className="field-input mt-2 w-full" value={plan} onChange={(e) => setPlan(e.target.value)}>{PLANS.map((p) => <option key={p} value={p}>{p}</option>)}</Listbox>
              <span className="block text-xs text-ink-500 mt-2">Recorded for future billing; nothing is charged or limited yet.</span>
            </label>
            <Input label="Renewal date (optional)" type="date" value={renewal} onChange={(e) => setRenewal(e.target.value)} />
            <div className="md:col-span-2">
              <Button type="submit" loading={create.isPending} disabled={name.trim().length < 2 || !email.includes('@')}>Create company and generate code</Button>
            </div>
          </form>
          {create.isError && <Alert tone="danger">{apiErrorMessage(create.error)}</Alert>}
          {created && (
            <Alert tone="success">
              <p><strong>{created.name}</strong> is ready. Company code: <span className="font-mono">{created.signupCode}</span></p>
              <p className="mt-2 text-xs">{created.invitationSent ? `An invitation was emailed to ${created.superAdminEmail}.` : `The email could not be sent. Give ${created.superAdminEmail} this link (valid 7 days): ${created.invitationLink}`}</p>
            </Alert>
          )}
        </section>

        {note && <Alert tone="info">{note}</Alert>}
        {act.isError && <Alert tone="danger">{apiErrorMessage(act.error)}</Alert>}

        <section className="space-y-4">
          <h2 className="text-sm font-semibold text-ink-100">All companies</h2>
          {list.isLoading && <p className="text-sm text-ink-500">Loading…</p>}
          {list.isError && <Alert tone="danger">{apiErrorMessage(list.error)}</Alert>}
          <ul className="space-y-4">
            {(list.data ?? []).map((c) => (
              <li key={c.id} className="rounded-lg border border-base-600 p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-ink-100">{c.name} <span className={`ml-2 text-xs ${c.isActive ? 'text-emerald-400' : 'text-red-400'}`}>{c.isActive ? 'On' : 'Suspended'}</span></p>
                    <p className="text-xs text-ink-500">{c.slug} · plan {c.planTier ?? 'none'} · renews {day(c.currentPeriodEnd)}</p>
                  </div>
                  <p className="text-xs text-ink-300">{c.activeUsers} people · {c.activeProjects} projects</p>
                </div>
                {c.signupCode && <p className="text-xs text-ink-500">Sign-up link: <span className="font-mono break-all">{signupLink(c.signupCode)}</span></p>}
                {c.superAdmins === 0 && <p className="text-xs text-amber-400">No super admin has accepted the invitation yet.</p>}
                <div className="flex flex-wrap gap-2">
                  {c.signupCode && <button type="button" className="btn-secondary !px-4 !py-2" onClick={() => navigator.clipboard.writeText(signupLink(c.signupCode!))}>Copy link</button>}
                  <button type="button" className="btn-secondary !px-4 !py-2" onClick={() => newCode(c)}>Replace code</button>
                  {c.superAdmins === 0 && <button type="button" className="btn-secondary !px-4 !py-2" onClick={() => reinvite(c)}>Re-send invitation</button>}
                  <button type="button" className="btn-secondary !px-4 !py-2" onClick={() => toggle(c)}>{c.isActive ? 'Suspend' : 'Switch back on'}</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
