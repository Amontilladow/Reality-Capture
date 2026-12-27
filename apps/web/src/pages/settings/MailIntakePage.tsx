import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_RULES, DISCIPLINE_TAB_LABELS, RFI_DISCIPLINES, RFI_DISCIPLINE_LABELS, type DocumentCategory } from '@engineeringos/types';
import { PageHeader } from '../../components/layout/PageHeader';
import { Alert } from '../../components/ui/Alert';
import { Listbox } from '../../components/ui/Listbox';
import { SettingsLayout, SettingsSection, SettingsStatus } from '../../components/ui/Settings';
import { API_BASE, apiErrorMessage } from '../../lib/api/client';
import { listProjects } from '../../lib/api/projects.api';
import { listUsers } from '../../lib/api/users.api';
import { listProjectContractors } from '../../lib/api/project-contractors.api';
import { COMPANY_ROLE_LABELS } from '../../lib/constants/issue-constants';
import { useMailIntakeStatus } from '../../lib/hooks/use-mail-intake-status';
import {
  addIntakeAddress, connectOpenInbox, disconnectOpenInbox, dismissIntakeFile, getIntakeConnection, listIntakeAddresses, listIntakeItems,
  registerIntakeFile, removeIntakeAddress, setIntakeAddressActive, syncMailIntake,
  type IntakeAddress, type IntakeItem, type IntakeStatus, type IntakeTarget, type NewIntakeAddress,
} from '../../lib/api/mail-intake.api';
import { projectKeys } from '../../lib/query-keys';

const TARGET_LABEL: Record<IntakeTarget, string> = { rfi: 'New RFI', document: 'Documents Hub review', snag: 'New snag' };
const STATUS_LABEL: Record<IntakeStatus, string> = {
  processing: 'Filing…', filed: 'Filed', reply_attached: 'Reply attached', pending_review: 'Pending Engineering Review', registered: 'Registered',
  no_address: 'No intake address', rejected_sender: 'Sender not allowed', failed: 'Failed',
};
const STATUS_TONE: Record<IntakeStatus, string> = {
  processing: 'bg-base-700 text-ink-300', filed: 'bg-ok/15 text-ok', reply_attached: 'bg-ok/15 text-ok', pending_review: 'bg-warn/15 text-warn',
  registered: 'bg-ok/15 text-ok', no_address: 'bg-base-700 text-ink-300', rejected_sender: 'bg-danger/15 text-danger', failed: 'bg-danger/15 text-danger',
};
const SKIP_LABEL: Record<string, string> = {
  not_stored: 'not kept by OpenInbox (turn on attachment storage)', type: 'file type not accepted here', size: 'too large',
  too_many: 'too many files', inline: 'inline image', download_failed: 'could not be downloaded',
};
const ERROR_LABEL: Record<string, string> = {
  http_401: 'OpenInbox no longer accepts the API key. Connect again with a new key.', http_403: 'The API key lost its read permission.',
  http_429: 'OpenInbox asked M4OS to slow down. It will catch up on the next mail.', address_blocked: 'The OpenInbox address is not allowed.',
  sync_failed: 'The last check for mail failed.',
};
const RESOURCE_LINK: Record<string, (projectId: string, id: string) => string> = {
  rfi: (p, id) => `/projects/${p}/rfis/${id}`,
  snag_item: (p) => `/projects/${p}/snagging`,
};

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Never');
const size = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const userName = (u: { firstName?: string; lastName?: string; email: string }) => [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email;

const EMPTY_ADDRESS: NewIntakeAddress = { projectId: '', address: '', target: 'rfi', rfiDiscipline: 'other', documentCategory: 'SITE_DRAWING', fileAsUserId: '', alertRole: '', allowedSenderDomains: [] };

// Super admin only (the API enforces it; the nav shows this page only to the super admin, and only while the
// API reports OpenInbox as enabled). Phone first: every section is one column under 1024 px.
export default function MailIntakePage() {
  const qc = useQueryClient();
  const status = useMailIntakeStatus();
  const enabled = status.data?.enabled === true;
  const connection = useQuery({ queryKey: ['mail-intake-connection'], queryFn: getIntakeConnection, enabled });
  const addresses = useQuery({ queryKey: ['mail-intake-addresses'], queryFn: listIntakeAddresses, enabled });
  const items = useQuery({ queryKey: ['mail-intake-items'], queryFn: () => listIntakeItems(), enabled });
  const projects = useQuery({ queryKey: projectKeys.listFor('all-for-mail-intake'), queryFn: () => listProjects({ perPage: 200 }), enabled });
  const users = useQuery({ queryKey: ['company-users', 'mail-intake'], queryFn: listUsers, enabled });

  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [webhookUrl, setWebhookUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [form, setForm] = useState<NewIntakeAddress>(EMPTY_ADDRESS);
  const [domains, setDomains] = useState('');

  const refresh = () => ['mail-intake-connection', 'mail-intake-addresses', 'mail-intake-items'].forEach((k) => void qc.invalidateQueries({ queryKey: [k] }));
  const connect = useMutation({
    mutationFn: () => connectOpenInbox({ baseUrl: baseUrl.trim(), apiKey: apiKey.trim() }),
    onSuccess: (r) => {
      setApiKey('');
      setWebhookUrl(new URL(`${API_BASE.replace(/\/$/, '')}${r.webhookPath}`, window.location.origin).toString());
      void qc.invalidateQueries({ queryKey: ['mail-intake-connection'] });
    },
  });
  const disconnect = useMutation({ mutationFn: disconnectOpenInbox, onSuccess: () => { setWebhookUrl(null); refresh(); } });
  const sync = useMutation({ mutationFn: syncMailIntake, onSuccess: refresh });
  const add = useMutation({
    mutationFn: () => addIntakeAddress({
      ...form, address: form.address.trim(), alertRole: form.alertRole || undefined,
      rfiDiscipline: form.target === 'rfi' ? form.rfiDiscipline : undefined, documentCategory: form.target === 'document' ? form.documentCategory : undefined,
      allowedSenderDomains: domains.split(/[\s,;]+/).map((d) => d.trim()).filter(Boolean),
    }),
    onSuccess: () => { setForm({ ...EMPTY_ADDRESS, projectId: form.projectId, fileAsUserId: form.fileAsUserId }); setDomains(''); void qc.invalidateQueries({ queryKey: ['mail-intake-addresses'] }); },
  });
  const toggle = useMutation({ mutationFn: (a: IntakeAddress) => setIntakeAddressActive(a.id, !a.isActive), onSuccess: () => void qc.invalidateQueries({ queryKey: ['mail-intake-addresses'] }) });
  const remove = useMutation({ mutationFn: (id: string) => removeIntakeAddress(id), onSuccess: () => void qc.invalidateQueries({ queryKey: ['mail-intake-addresses'] }) });

  const projectList = projects.data?.data ?? [];
  const userList = users.data?.data ?? [];
  const pending = useMemo(() => (items.data ?? []).filter((i) => i.status === 'pending_review'), [items.data]);
  const addressById = useMemo(() => new Map((addresses.data ?? []).map((a) => [a.id, a])), [addresses.data]);
  const roles = useMemo(() => Object.entries(COMPANY_ROLE_LABELS).sort((a, b) => a[1].localeCompare(b[1])), []);

  if (status.isLoading) return <div className="p-4 sm:p-6 text-sm text-ink-500">Loading…</div>;
  if (!enabled) {
    return (<><PageHeader eyebrow="Admin" title="Email intake" /><div className="p-4 sm:p-6"><Alert tone="info">Email intake is not enabled for this workspace yet.</Alert></div></>);
  }

  const c = connection.data;
  const canAdd = form.projectId && form.address.includes('@') && form.fileAsUserId && (form.target !== 'document' || form.documentCategory);

  return (
    <>
      <PageHeader eyebrow="Admin" title="Email intake" subtitle="Mail sent to a project address becomes an RFI, a snag or a document for engineering review." />
      <SettingsLayout>
        <SettingsSection
          title="OpenInbox connection"
          description={<>M4OS reads intake mail from your OpenInbox through its Inbox API. Use a key with the read permission, limited to the intake mailboxes. Mail received before you connect is never filed.</>}
          footer={<>
            {c && <button type="button" className="btn-ghost text-danger" disabled={disconnect.isPending} onClick={() => { if (window.confirm('Disconnect OpenInbox? M4OS deletes the saved key and stops filing mail.')) disconnect.mutate(); }}>Disconnect</button>}
            {c && <button type="button" className="btn-secondary" disabled={sync.isPending} onClick={() => sync.mutate()}>{sync.isPending ? 'Checking…' : 'Check for new mail'}</button>}
            <button type="button" className="btn-primary" disabled={connect.isPending || !baseUrl.trim() || !apiKey.trim()} onClick={() => connect.mutate()}>{connect.isPending ? 'Checking the key…' : c ? 'Connect again' : 'Connect'}</button>
          </>}
        >
          {c ? (
            <SettingsStatus label="Instance" value={c.baseUrl} detail={`Last check: ${when(c.lastSyncAt)}`}
              badge={<span className={c.lastErrorCode ? 'badge bg-danger/15 text-danger' : 'badge bg-ok/15 text-ok'}>{c.lastErrorCode ? 'Needs attention' : 'Connected'}</span>} />
          ) : !connection.isLoading && <SettingsStatus label="Instance" value="Not connected" />}
          {c?.lastErrorCode && <p className="field-error">{ERROR_LABEL[c.lastErrorCode] ?? 'The last check for mail failed.'}</p>}
          {sync.data && <p className="text-xs text-ok">Checked {sync.data.checked} new {sync.data.checked === 1 ? 'mail' : 'mails'}: {sync.data.filed} filed, {sync.data.skipped} skipped, {sync.data.failed} failed.</p>}
          {sync.isError && <p className="field-error">{apiErrorMessage(sync.error)}</p>}
          {webhookUrl && (
            <Alert tone="success">
              <span className="block font-semibold">Connected. Copy this webhook address now: it is shown only once.</span>
              <span className="block mt-2 text-xs">In OpenInbox, open Admin, Mail flow, Webhooks, add a JSON webhook for new mail to your intake addresses, and paste it there.</span>
              <code className="block mt-2 break-all text-xs">{webhookUrl}</code>
              <button type="button" className="btn-secondary !px-4 !py-2 mt-2" onClick={() => { void navigator.clipboard?.writeText(webhookUrl); setCopied(true); }}>{copied ? 'Copied' : 'Copy address'}</button>
            </Alert>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div><label className="field-label" htmlFor="mi-base">OpenInbox address</label><input id="mi-base" className="field-input" placeholder="https://mail.m4os.com" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} inputMode="url" autoComplete="off" /></div>
            <div><label className="field-label" htmlFor="mi-key">Inbox API key</label><input id="mi-key" type="password" className="field-input" placeholder="oik_…" value={apiKey} onChange={(e) => setApiKey(e.target.value)} autoComplete="new-password" /></div>
          </div>
          <p className="text-xs text-ink-500">The key is checked with OpenInbox, then stored encrypted and never shown again. Connecting again replaces the key and the webhook address.</p>
          {connect.isError && <p className="field-error">{apiErrorMessage(connect.error)}</p>}
          {disconnect.isError && <p className="field-error">{apiErrorMessage(disconnect.error)}</p>}
        </SettingsSection>

        <SettingsSection
          title="Intake addresses"
          description={<>Each address belongs to one project and files its mail one way. Replies in the same conversation, or that quote an RFI or snag number, are added to that item instead.</>}
          footer={<button type="button" className="btn-primary" disabled={!canAdd || add.isPending} onClick={() => add.mutate()}>{add.isPending ? 'Adding…' : 'Add address'}</button>}
        >
          {(addresses.data ?? []).length === 0 && !addresses.isLoading && <p className="text-sm text-ink-500">No intake addresses yet.</p>}
          <ul className="space-y-2">
            {(addresses.data ?? []).map((a) => (
              <li key={a.id} className="rounded-lg border border-base-700/60 bg-base-900/40 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-ink-100 break-all">{a.address}</p>
                    <p className="text-xs text-ink-500 mt-2">{a.projectName ?? 'Project'} · {TARGET_LABEL[a.target]}{a.target === 'document' && a.documentCategory ? ` (${DOCUMENT_CATEGORY_RULES[a.documentCategory as DocumentCategory]?.label ?? a.documentCategory})` : ''}</p>
                    <p className="text-xs text-ink-500">Filed as {a.fileAsUserName ?? 'user'}{a.alertRole ? ` · alerts ${COMPANY_ROLE_LABELS[a.alertRole as keyof typeof COMPANY_ROLE_LABELS] ?? a.alertRole}` : ''}</p>
                    <p className="text-xs text-ink-500">{a.allowedSenderDomains.length ? `Only from ${a.allowedSenderDomains.join(', ')}` : 'From any sender'}</p>
                  </div>
                  <span className={a.isActive ? 'badge bg-ok/15 text-ok' : 'badge bg-base-700 text-ink-300'}>{a.isActive ? 'On' : 'Paused'}</span>
                </div>
                <div className="flex flex-wrap gap-2 mt-2">
                  <button type="button" className="btn-secondary !px-4 !py-2" disabled={toggle.isPending} onClick={() => toggle.mutate(a)}>{a.isActive ? 'Pause' : 'Turn on'}</button>
                  <button type="button" className="btn-ghost !px-4 !py-2 text-danger" disabled={remove.isPending} onClick={() => { if (window.confirm(`Remove ${a.address}? Mail sent to it will no longer be filed.`)) remove.mutate(a.id); }}>Remove</button>
                </div>
              </li>
            ))}
          </ul>
          {(toggle.isError || remove.isError) && <p className="field-error">{apiErrorMessage(toggle.error ?? remove.error)}</p>}

          <div className="field-label border-t border-base-700/60 pt-4">Add an address</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div><label className="field-label" htmlFor="mi-addr">Address</label><input id="mi-addr" type="email" className="field-input" placeholder="ybv-rfi@m4os.com" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} autoComplete="off" /></div>
            <div><label className="field-label" htmlFor="mi-project">Project</label>
              <Listbox id="mi-project" aria-label="Project" className="field-input" value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value })}>
                <option value="">Select a project…</option>
                {projectList.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Listbox></div>
            <div><label className="field-label" htmlFor="mi-target">Mail becomes</label>
              <Listbox id="mi-target" aria-label="Mail becomes" className="field-input" value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value as IntakeTarget })}>
                <option value="rfi">{TARGET_LABEL.rfi}</option><option value="document">{TARGET_LABEL.document}</option><option value="snag">{TARGET_LABEL.snag}</option>
              </Listbox></div>
            {form.target === 'rfi' && (
              <div><label className="field-label" htmlFor="mi-disc">RFI discipline</label>
                <Listbox id="mi-disc" aria-label="RFI discipline" className="field-input" value={form.rfiDiscipline} onChange={(e) => setForm({ ...form, rfiDiscipline: e.target.value })}>
                  {RFI_DISCIPLINES.map((d) => <option key={d} value={d}>{RFI_DISCIPLINE_LABELS[d]}</option>)}
                </Listbox></div>
            )}
            {form.target === 'document' && (
              <div><label className="field-label" htmlFor="mi-cat">Documents Hub category</label>
                <Listbox id="mi-cat" aria-label="Documents Hub category" className="field-input" value={form.documentCategory} onChange={(e) => setForm({ ...form, documentCategory: e.target.value })}>
                  {DOCUMENT_CATEGORIES.map((cat) => <option key={cat} value={cat}>{DOCUMENT_CATEGORY_RULES[cat].label}</option>)}
                </Listbox></div>
            )}
            <div><label className="field-label" htmlFor="mi-user">File as</label>
              <Listbox id="mi-user" aria-label="File as" className="field-input" value={form.fileAsUserId} onChange={(e) => setForm({ ...form, fileAsUserId: e.target.value })}>
                <option value="">Select a person…</option>
                {userList.map((u) => <option key={u.id} value={u.id}>{userName(u)}</option>)}
              </Listbox></div>
            <div><label className="field-label" htmlFor="mi-role">Alert role</label>
              <Listbox id="mi-role" aria-label="Alert role" className="field-input" value={form.alertRole ?? ''} onChange={(e) => setForm({ ...form, alertRole: e.target.value })}>
                <option value="">The person it is filed as</option>
                {roles.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </Listbox></div>
            <div className="sm:col-span-2"><label className="field-label" htmlFor="mi-domains">Only accept mail from (optional)</label><input id="mi-domains" className="field-input" placeholder="pmc.ae, consultant.com" value={domains} onChange={(e) => setDomains(e.target.value)} autoComplete="off" /></div>
          </div>
          {add.isError && <p className="field-error">{apiErrorMessage(add.error)}</p>}
        </SettingsSection>

        <SettingsSection
          title="Pending Engineering Review"
          description={<>Drawings and documents received by email, with the sender and date kept. Check each file, then register it in the Documents Hub; it goes in as Under Review.</>}
        >
          {pending.length === 0 && <p className="text-sm text-ink-500">Nothing is waiting for review.</p>}
          <ul className="space-y-4">
            {pending.map((item) => <PendingItem key={item.id} item={item} category={(addressById.get(item.addressId ?? '')?.documentCategory ?? 'SITE_DRAWING') as DocumentCategory} onChange={refresh} />)}
          </ul>
        </SettingsSection>

        <SettingsSection title="Recent mail" description={<>The last 100 mails M4OS read from OpenInbox and what each became.</>}>
          {(items.data ?? []).length === 0 && !items.isLoading && <p className="text-sm text-ink-500">No mail yet.</p>}
          <ul className="divide-y divide-base-700/60">
            {(items.data ?? []).map((i) => {
              const link = i.projectId && i.resourceId && RESOURCE_LINK[i.resourceType ?? ''] ? RESOURCE_LINK[i.resourceType!](i.projectId, i.resourceId) : null;
              return (
                <li key={i.id} className="py-2 first:pt-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm text-ink-100 min-w-0 break-words">{i.subject || '(no subject)'}</p>
                    <span className={`badge ${STATUS_TONE[i.status]}`}>{STATUS_LABEL[i.status]}</span>
                  </div>
                  <p className="text-xs text-ink-500">{i.fromName ? `${i.fromName} · ` : ''}{i.fromAddress} · {when(i.receivedAt)}{i.projectName ? ` · ${i.projectName}` : ''}</p>
                  {link && <Link to={link} className="text-xs underline text-ink-300">Open</Link>}
                </li>
              );
            })}
          </ul>
        </SettingsSection>
      </SettingsLayout>
    </>
  );
}

function PendingItem({ item, category, onChange }: { item: IntakeItem; category: DocumentCategory; onChange: () => void }) {
  return (
    <li className="rounded-lg border border-base-700/60 bg-base-900/40 p-4 space-y-2">
      <p className="text-sm font-semibold text-ink-100 break-words">{item.subject || '(no subject)'}</p>
      <p className="text-xs text-ink-500">{item.fromName ? `${item.fromName} · ` : ''}{item.fromAddress} · {when(item.receivedAt)}{item.projectName ? ` · ${item.projectName}` : ''}</p>
      {item.bodyText && <p className="text-xs text-ink-300 whitespace-pre-line line-clamp-4">{item.bodyText}</p>}
      <ul className="space-y-2">
        {item.files.map((f, index) => (
          <li key={`${item.id}-${index}`} className="border-t border-base-700/60 pt-2">
            <p className="text-sm text-ink-100 break-all">{f.name} <span className="text-xs text-ink-500">{size(f.size)}</span></p>
            {!f.storageKey ? <p className="text-xs text-ink-500">Not filed: {SKIP_LABEL[f.skippedReason ?? ''] ?? 'skipped'}.</p>
              : f.drawingId ? <p className="text-xs text-ok">Registered in the Documents Hub.</p>
              : f.dismissed ? <p className="text-xs text-ink-500">Dismissed.</p>
              : <RegisterForm item={item} index={index} category={category} onDone={onChange} />}
          </li>
        ))}
      </ul>
    </li>
  );
}

function RegisterForm({ item, index, category, onDone }: { item: IntakeItem; index: number; category: DocumentCategory; onDone: () => void }) {
  const s = item.suggestions?.[index] ?? null;
  const rule = DOCUMENT_CATEGORY_RULES[category];
  const [number, setNumber] = useState(s?.drawingNumber ?? '');
  const [title, setTitle] = useState(s?.drawingTitle ?? '');
  const [revision, setRevision] = useState(s?.revisionNumber ?? '');
  const [contractorId, setContractorId] = useState('');
  const [submissionType, setSubmissionType] = useState(rule.fixedPartyType ?? '');
  const [discipline, setDiscipline] = useState('');
  const contractors = useQuery({
    queryKey: projectKeys.contractors(item.projectId, 'mail-intake'), queryFn: () => listProjectContractors(item.projectId!),
    enabled: rule.requiresContractor && !!item.projectId,
  });
  const register = useMutation({
    mutationFn: () => registerIntakeFile(item.id, index, {
      drawingNumber: number.trim(), drawingTitle: title.trim(), revisionNumber: revision.trim(),
      ...(rule.requiresContractor ? { contractorId, submissionType: submissionType || undefined, discipline: discipline ? DISCIPLINE_TAB_LABELS[discipline as keyof typeof DISCIPLINE_TAB_LABELS] : undefined } : {}),
    }),
    onSuccess: onDone,
  });
  const dismiss = useMutation({ mutationFn: () => dismissIntakeFile(item.id, index), onSuccess: onDone });
  const id = `mi-${item.id}-${index}`;
  const ready = number.trim() && title.trim() && revision.trim() && (!rule.requiresContractor || (contractorId && discipline && (rule.fixedPartyType || submissionType)));
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <div><label className="field-label" htmlFor={`${id}-n`}>Number</label><input id={`${id}-n`} className="field-input" value={number} onChange={(e) => setNumber(e.target.value)} /></div>
        <div><label className="field-label" htmlFor={`${id}-r`}>Revision</label><input id={`${id}-r`} className="field-input" value={revision} onChange={(e) => setRevision(e.target.value)} /></div>
        <div><label className="field-label" htmlFor={`${id}-t`}>Title</label><input id={`${id}-t`} className="field-input" value={title} onChange={(e) => setTitle(e.target.value)} /></div>
        {rule.requiresContractor && (<>
          <div><label className="field-label" htmlFor={`${id}-c`}>Contractor</label>
            <Listbox id={`${id}-c`} aria-label="Contractor" className="field-input" value={contractorId} onChange={(e) => setContractorId(e.target.value)}>
              <option value="">Select…</option>
              {(contractors.data ?? []).filter((c) => !rule.fixedPartyType || c.partyType === rule.fixedPartyType).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Listbox></div>
          {!rule.fixedPartyType && (
            <div><label className="field-label" htmlFor={`${id}-s`}>Submitted by</label>
              <Listbox id={`${id}-s`} aria-label="Submitted by" className="field-input" value={submissionType} onChange={(e) => setSubmissionType(e.target.value)}>
                <option value="">Select…</option><option value="main_contractor">Main Contractor</option><option value="subcontractor">Subcontractor</option>
              </Listbox></div>
          )}
          <div><label className="field-label" htmlFor={`${id}-d`}>Discipline</label>
            <Listbox id={`${id}-d`} aria-label="Discipline" className="field-input" value={discipline} onChange={(e) => setDiscipline(e.target.value)}>
              <option value="">Select…</option>
              {rule.disciplines.map((d) => <option key={d} value={d}>{DISCIPLINE_TAB_LABELS[d]}</option>)}
            </Listbox></div>
        </>)}
      </div>
      {(register.isError || dismiss.isError) && <p className="field-error">{apiErrorMessage(register.error ?? dismiss.error)}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary !px-4 !py-2" disabled={!ready || register.isPending} onClick={() => register.mutate()}>{register.isPending ? 'Registering…' : 'Register in Documents Hub'}</button>
        <button type="button" className="btn-ghost !px-4 !py-2" disabled={dismiss.isPending} onClick={() => dismiss.mutate()}>Dismiss</button>
      </div>
    </div>
  );
}
