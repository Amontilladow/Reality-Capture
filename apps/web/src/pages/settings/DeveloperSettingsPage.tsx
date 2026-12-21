import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../../components/layout/PageHeader';
import { listApiKeys, createApiKey, revokeApiKey, setApiKeyProjects, type ApiKey } from '../../lib/api/api-keys.api';
import { listProjects } from '../../lib/api/projects.api';
import { SettingsLayout, SettingsSection } from '../../components/ui/Settings';
import {
  listWebhookEndpoints, createWebhookEndpoint, deleteWebhookEndpoint, setWebhookActive,
  listWebhookDeliveries, WEBHOOK_EVENT_TYPES, type WebhookEndpoint,
} from '../../lib/api/webhooks.api';
import { apiErrorMessage } from '../../lib/api/client';
import { useAuthStore } from '../../store/auth.store';
import { SignupLinkSection } from '../../components/projects/SignupLinkSection';

function SecretReveal({ label, secret }: { label: string; secret: string }) {
  const [copied, setCopied] = useState(false);
  async function handleCopy() {
    await navigator.clipboard.writeText(secret);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }
  return (
    <div className="rounded-lg border border-danger/40 bg-danger/10 p-4 space-y-2">
      <p className="text-xs text-danger font-medium">{label}: copy it now, it won’t be shown again.</p>
      <div className="flex items-center gap-2">
        <input readOnly value={secret} className="field-input flex-1 min-w-0 text-xs font-mono" onFocus={(e) => e.target.select()} />
        <button onClick={handleCopy} className="btn-secondary !px-4 !py-2 ">{copied ? 'Copied!' : 'Copy'}</button>
      </div>
    </div>
  );
}

// Phase 2: every API key is limited to the projects chosen here (owner decision: no unrestricted
// company-wide access to project data). Keys created before this change are shown as company-wide
// and can be converted by assigning projects.
function ProjectPicker({ projects, selected, onChange }: {
  projects: { id: string; name: string }[]; selected: string[]; onChange: (ids: string[]) => void;
}) {
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((p) => p !== id) : [...selected, id]);
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="field-label">Projects this key may read</span>
        <button type="button" className="btn-ghost !px-2 !py-2 text-xs" onClick={() => onChange(selected.length === projects.length ? [] : projects.map((p) => p.id))}>
          {selected.length === projects.length ? 'Clear all' : 'Select all'}
        </button>
      </div>
      <div className="max-h-40 overflow-y-auto border border-base-700/60 rounded p-2 space-y-2">
        {projects.length === 0 && <p className="text-xs text-ink-500">No projects yet.</p>}
        {projects.map((p) => (
          <label key={p.id} className="flex items-center gap-2 text-sm text-ink-100">
            <input type="checkbox" checked={selected.includes(p.id)} onChange={() => toggle(p.id)} />
            {p.name}
          </label>
        ))}
      </div>
    </div>
  );
}

function ApiKeysSection() {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editSelected, setEditSelected] = useState<string[]>([]);

  const keysQuery = useQuery({ queryKey: ['api-keys'], queryFn: listApiKeys });
  const projectsQuery = useQuery({ queryKey: ['api-key-projects'], queryFn: () => listProjects({ perPage: 100 }) });
  const projects = (projectsQuery.data?.data ?? []).map((p) => ({ id: p.id, name: p.name }));
  const projectName = (id: string) => projects.find((p) => p.id === id)?.name ?? id.slice(0, 8);

  const createMutation = useMutation({
    mutationFn: () => createApiKey(name.trim(), selected),
    onSuccess: () => { setName(''); setSelected([]); queryClient.invalidateQueries({ queryKey: ['api-keys'] }); },
  });
  const revokeMutation = useMutation({
    mutationFn: (keyId: string) => revokeApiKey(keyId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['api-keys'] }),
  });
  const projectsMutation = useMutation({
    mutationFn: (keyId: string) => setApiKeyProjects(keyId, editSelected),
    onSuccess: () => { setEditingKey(null); queryClient.invalidateQueries({ queryKey: ['api-keys'] }); },
  });

  return (
    <SettingsSection
      title="Public API keys"
      description="Authenticate read-only requests to projects, captures, issues and progress with the X-API-Key header. A key can only read the projects you select."
    >
      <div className="space-y-4">
        <div className="field-label">New key</div>
        <div>
          <label className="field-label" htmlFor="apikey-name">Name</label>
          <input id="apikey-name" className="field-input" placeholder="e.g. Procore sync" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <ProjectPicker projects={projects} selected={selected} onChange={setSelected} />
        <div className="flex justify-end">
          <button onClick={() => createMutation.mutate()} disabled={!name.trim() || selected.length === 0 || createMutation.isPending} className="btn-primary">
            {createMutation.isPending ? 'Generating…' : 'Generate key'}
          </button>
        </div>
      </div>
      {createMutation.isError && <p className="field-error">{apiErrorMessage(createMutation.error)}</p>}
      {createMutation.data && <SecretReveal label="API key" secret={createMutation.data.apiKey} />}

      <div className="field-label border-t border-base-700/60 pt-4">Keys</div>
      {(keysQuery.data?.length ?? 0) === 0 ? (
        <p className="text-sm text-ink-500">No API keys yet.</p>
      ) : (
        <div className="divide-y divide-base-700/60 rounded-lg border border-base-700/60">
          {(keysQuery.data ?? []).map((k: ApiKey) => (
            <div key={k.id} className="px-4 py-2 text-sm space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-ink-100 font-medium">{k.name}</span>
                  <span className="text-ink-500 ml-2 text-xs font-mono">{k.keyPrefix}…</span>
                  {k.revokedAt && <span className="badge bg-base-700 text-ink-500 ml-2">Revoked</span>}
                  {!k.revokedAt && k.projectAccess === 'legacy_all' && <span className="badge bg-base-700 text-danger ml-2">Company-wide (assign projects)</span>}
                  {!k.revokedAt && k.projectAccess === 'scoped' && (
                    <span className="text-ink-500 ml-2 text-xs">{k.projectIds.length} project{k.projectIds.length === 1 ? '' : 's'}: {k.projectIds.slice(0, 3).map(projectName).join(', ')}{k.projectIds.length > 3 ? '…' : ''}</span>
                  )}
                </div>
                {!k.revokedAt && (
                  <div className="flex items-center gap-2">
                    <button onClick={() => { setEditingKey(editingKey === k.id ? null : k.id); setEditSelected(k.projectIds); }} className="btn-ghost !px-2 !py-2">
                      {k.projectAccess === 'legacy_all' ? 'Assign projects' : 'Manage projects'}
                    </button>
                    <button onClick={() => revokeMutation.mutate(k.id)} disabled={revokeMutation.isPending} className="btn-ghost !px-2 !py-2 text-danger">
                      Revoke
                    </button>
                  </div>
                )}
              </div>
              {editingKey === k.id && (
                <div className="space-y-2">
                  <ProjectPicker projects={projects} selected={editSelected} onChange={setEditSelected} />
                  <button onClick={() => projectsMutation.mutate(k.id)} disabled={editSelected.length === 0 || projectsMutation.isPending} className="btn-primary">
                    {projectsMutation.isPending ? 'Saving…' : 'Save projects'}
                  </button>
                  {projectsMutation.isError && <p className="field-error">{apiErrorMessage(projectsMutation.error)}</p>}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </SettingsSection>
  );
}

function DeliveriesList({ endpointId }: { endpointId: string }) {
  const deliveriesQuery = useQuery({ queryKey: ['webhook-deliveries', endpointId], queryFn: () => listWebhookDeliveries(endpointId) });
  if ((deliveriesQuery.data?.length ?? 0) === 0) return <p className="text-xs text-ink-500 px-4 pb-2">No deliveries yet.</p>;
  return (
    <div className="px-4 pb-2 space-y-2">
      {(deliveriesQuery.data ?? []).slice(0, 10).map((d) => (
        <div key={d.id} className="flex items-center justify-between text-xs">
          <span className="text-ink-300">{d.eventType}</span>
          <span className={d.status === 'delivered' ? 'text-ok' : 'text-danger'}>
            {d.status} ({d.attempts} attempt{d.attempts === 1 ? '' : 's'})
          </span>
        </div>
      ))}
    </div>
  );
}

function WebhooksSection() {
  const queryClient = useQueryClient();
  const [url, setUrl] = useState('');
  const [eventTypes, setEventTypes] = useState<string[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const endpointsQuery = useQuery({ queryKey: ['webhook-endpoints'], queryFn: listWebhookEndpoints });
  const createMutation = useMutation({
    mutationFn: () => createWebhookEndpoint(url.trim(), eventTypes),
    onSuccess: () => { setUrl(''); setEventTypes([]); queryClient.invalidateQueries({ queryKey: ['webhook-endpoints'] }); },
  });
  const toggleActiveMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => setWebhookActive(id, isActive),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['webhook-endpoints'] }),
  });
  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteWebhookEndpoint(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['webhook-endpoints'] }),
  });

  function toggleEventType(type: string) {
    setEventTypes((prev) => (prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type]));
  }

  return (
    <SettingsSection
      title="Webhooks"
      description="Receive an HMAC-signed POST (X-Webhook-Signature) when an issue is created, an issue's status changes, or a capture is uploaded."
    >
      <div className="space-y-4">
        <div className="field-label">New webhook</div>
        <div>
          <label className="field-label" htmlFor="webhook-url">Endpoint URL (https)</label>
          <input id="webhook-url" className="field-input" placeholder="https://example.com/webhooks/m4os" value={url} onChange={(e) => setUrl(e.target.value)} />
        </div>
        <div className="flex flex-wrap gap-4">
          {WEBHOOK_EVENT_TYPES.map((type) => (
            <label key={type} className="flex items-center gap-2 text-xs text-ink-300">
              <input type="checkbox" checked={eventTypes.includes(type)} onChange={() => toggleEventType(type)} />
              {type}
            </label>
          ))}
        </div>
        <div className="flex justify-end">
          <button
            onClick={() => createMutation.mutate()}
            disabled={!url.trim() || eventTypes.length === 0 || createMutation.isPending}
            className="btn-primary"
          >
            {createMutation.isPending ? 'Creating…' : 'Add webhook'}
          </button>
        </div>
      </div>
      {createMutation.isError && <p className="field-error">{apiErrorMessage(createMutation.error)}</p>}
      {createMutation.data && <SecretReveal label="Signing secret" secret={createMutation.data.secret} />}

      <div className="field-label border-t border-base-700/60 pt-4">Endpoints</div>
      {(endpointsQuery.data?.length ?? 0) === 0 ? (
        <p className="text-sm text-ink-500">No webhook endpoints yet.</p>
      ) : (
        <div className="divide-y divide-base-700/60 rounded-lg border border-base-700/60">
          {(endpointsQuery.data ?? []).map((e: WebhookEndpoint) => (
            <div key={e.id}>
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
                <div className="min-w-0">
                  <div className="text-ink-100 font-mono text-xs break-all">{e.url}</div>
                  <div className="text-xs text-ink-500">{e.eventTypes.join(', ')}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className={`badge ${e.isActive ? 'bg-ok/15 text-ok' : 'bg-base-700 text-ink-500'}`}>{e.isActive ? 'Active' : 'Disabled'}</span>
                  <button onClick={() => setExpandedId(expandedId === e.id ? null : e.id)} className="text-xs text-blueprint hover:text-blueprint-hover">
                    {expandedId === e.id ? 'Hide' : 'Deliveries'}
                  </button>
                  <button
                    onClick={() => toggleActiveMutation.mutate({ id: e.id, isActive: !e.isActive })}
                    className="text-xs text-ink-500 hover:text-ink-300"
                  >
                    {e.isActive ? 'Disable' : 'Enable'}
                  </button>
                  <button onClick={() => deleteMutation.mutate(e.id)} className="text-xs text-danger hover:text-danger/80">Delete</button>
                </div>
              </div>
              {expandedId === e.id && <DeliveriesList endpointId={e.id} />}
            </div>
          ))}
        </div>
      )}
    </SettingsSection>
  );
}

export default function DeveloperSettingsPage() {
  // Unlike ApiKeysSection/WebhooksSection (both @Roles('company_admin');
  // company_admin or above), the signup code is gated to super_admin only
  // server-side (TenancyController), same sensitivity level as
  // updateSettings(). This nav item is reachable by any company_admin, so
  // render the section only when the API would actually accept the
  // request; a company_admin otherwise sees ApiKeys/Webhooks work fine
  // and the signup-code section silently absent, not an error.
  const isSuperAdmin = useAuthStore((s) => s.user?.companyRole === 'super_admin');

  return (
    <>
      <PageHeader eyebrow="Settings" title="Company settings" subtitle="Sign-up, API keys and webhooks for your company." />
      <SettingsLayout>
        {isSuperAdmin && (
          <SettingsSection title="Sign-up link" description="Only super admins can see and change this link.">
            <SignupLinkSection />
          </SettingsSection>
        )}
        <ApiKeysSection />
        <WebhooksSection />
      </SettingsLayout>
    </>
  );
}
