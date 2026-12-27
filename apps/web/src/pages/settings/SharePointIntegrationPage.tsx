import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../../components/layout/PageHeader';
import { apiErrorMessage } from '../../lib/api/client';
import { listProjects } from '../../lib/api/projects.api';
import { SettingsLayout, SettingsSection, SettingsStatus } from '../../components/ui/Settings';
import {
  getSharePointStatus, connectSharePoint, disconnectSharePoint, mapSharePointProjectSite, unmapSharePointProjectSite,
  type SharePointProjectSiteConfig,
} from '../../lib/api/sharepoint-integration.api';
import { triggerSiteDrawingSync } from '../../lib/api/site-drawings.api';
import { Listbox } from '../../components/ui/Listbox';
import { projectKeys } from '../../lib/query-keys';

const STATUS_QUERY_KEY = ['sharepoint-integration-status'];

function formatTimestamp(iso?: string): string {
  if (!iso) return 'Never';
  return new Date(iso).toLocaleString();
}

const EMPTY_SITE_FORM: SharePointProjectSiteConfig = {
  siteId: '', driveId: '', folderPath: '', drawingNumberField: '', drawingTitleField: '', disciplineField: '',
  buildingOrZoneField: '', floorOrLevelField: '', revisionNumberField: '', statusField: '', issueDateField: '',
};

// Company-admin-only config for the Site Drawing Hub's SharePoint adapter
// (server-gated by @Roles('company_admin') on
// SharePointIntegrationController; this page has no separate
// client-side gate, same convention DeveloperSettingsPage already
// follows: hidden from the nav for a non-admin, and a 403 from the API
// either way if they reach it directly).
export default function SharePointIntegrationPage() {
  const queryClient = useQueryClient();
  const [tenantId, setTenantId] = useState('');
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [siteForm, setSiteForm] = useState<SharePointProjectSiteConfig>(EMPTY_SITE_FORM);

  const statusQuery = useQuery({ queryKey: STATUS_QUERY_KEY, queryFn: getSharePointStatus });
  const projectsQuery = useQuery({ queryKey: projectKeys.listFor('all-for-sharepoint-mapping'), queryFn: () => listProjects({ perPage: 200 }) });

  const connectMutation = useMutation({
    mutationFn: () => connectSharePoint(tenantId.trim()),
    onSuccess: () => { setTenantId(''); queryClient.invalidateQueries({ queryKey: STATUS_QUERY_KEY }); },
  });

  const disconnectMutation = useMutation({
    mutationFn: disconnectSharePoint,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: STATUS_QUERY_KEY }),
  });

  const mapMutation = useMutation({
    mutationFn: () => mapSharePointProjectSite(selectedProjectId, stripEmpty(siteForm)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: STATUS_QUERY_KEY }),
  });

  const unmapMutation = useMutation({
    mutationFn: () => unmapSharePointProjectSite(selectedProjectId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: STATUS_QUERY_KEY }),
  });

  const syncMutation = useMutation({
    mutationFn: () => triggerSiteDrawingSync(selectedProjectId),
  });

  const status = statusQuery.data;
  const projects = projectsQuery.data?.data ?? [];
  const existingMapping = selectedProjectId ? status?.projectSites[selectedProjectId] : undefined;

  function selectProject(projectId: string) {
    setSelectedProjectId(projectId);
    syncMutation.reset();
    setSiteForm(status?.projectSites[projectId] ?? EMPTY_SITE_FORM);
  }

  return (
    <>
      <PageHeader eyebrow="Admin" title="SharePoint integration" subtitle="Connect a company's SharePoint tenant and map projects to a document library for the Site Drawing Hub." />
      <SettingsLayout>
        <SettingsSection
          title="Connection"
          description={<>
            The tenant ID is verified with Microsoft before it's saved. There's no separate credential to enter here.
            Every customer reuses this app's own Microsoft Entra registration; a tenant admin grants it access to
            specific SharePoint sites directly in Microsoft Entra / Graph, outside RealityCapture.
          </>}
          footer={
            <>
              {status?.connected && status.isActive && (
                <button onClick={() => disconnectMutation.mutate()} disabled={disconnectMutation.isPending} className="btn-ghost text-danger">
                  {disconnectMutation.isPending ? 'Disconnecting…' : 'Disconnect'}
                </button>
              )}
              <button onClick={() => connectMutation.mutate()} disabled={connectMutation.isPending || !tenantId.trim()} className="btn-primary">
                {connectMutation.isPending ? 'Verifying…' : 'Connect'}
              </button>
            </>
          }
        >
          {statusQuery.isLoading && <p className="text-sm text-ink-500">Loading…</p>}

          {!statusQuery.isLoading && status && (
            <SettingsStatus
              label="Tenant"
              value={status.connected ? status.tenantId : 'Not connected'}
              detail={status.connected && !status.isActive ? 'Disconnected, mappings kept' : undefined}
              badge={status.connected ? (
                <span className={status.lastSyncError ? 'badge bg-danger/15 text-danger' : 'badge bg-ok/15 text-ok'}>
                  {status.lastSyncError ? 'Sync issue' : 'OK'}
                </span>
              ) : undefined}
            />
          )}

          {status?.connected && (
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div><dt className="text-ink-500">Last successful sync</dt><dd className="text-ink-100 mt-0">{formatTimestamp(status.lastSuccessfulSyncAt)}</dd></div>
              <div><dt className="text-ink-500">Last attempted sync</dt><dd className="text-ink-100 mt-0">{formatTimestamp(status.lastAttemptedSyncAt)}</dd></div>
              {status.lastSyncError && <p className="field-error sm:col-span-2">{status.lastSyncError}</p>}
            </dl>
          )}
          {disconnectMutation.isError && <p className="field-error">{apiErrorMessage(disconnectMutation.error)}</p>}

          <div className="space-y-2">
            <label className="field-label" htmlFor="sp-tenant-id">{status?.connected ? 'Reconnect with a different tenant ID' : 'Tenant ID'}</label>
            <input id="sp-tenant-id" className="field-input" value={tenantId} onChange={(e) => setTenantId(e.target.value)} placeholder="e.g. contoso.onmicrosoft.com or a tenant GUID" />
            {connectMutation.isError && <p className="field-error">{apiErrorMessage(connectMutation.error)}</p>}
          </div>
        </SettingsSection>

        <SettingsSection
          title="Project site mapping"
          description={<>
            Map a project onto one SharePoint site and document library. The drive is checked for reachability before
            the mapping is saved. Column overrides are optional. Without them, the drawing number and title fall back
            to the filename, and the revision number falls back to SharePoint's own version label.
          </>}
          footer={selectedProjectId ? (
            <button
              onClick={() => mapMutation.mutate()}
              disabled={mapMutation.isPending || !siteForm.siteId.trim() || !siteForm.driveId.trim()}
              className="btn-primary"
            >
              {mapMutation.isPending ? 'Verifying…' : existingMapping ? 'Update mapping' : 'Save mapping'}
            </button>
          ) : undefined}
        >
          <div>
            <label className="field-label" htmlFor="sp-project">Project</label>
            <Listbox id="sp-project" aria-label="Project" className="field-input" value={selectedProjectId} onChange={(e) => selectProject(e.target.value)}>
              <option value="">Select a project…</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Listbox>
          </div>

          {selectedProjectId && (
            <div className="space-y-4">
              {existingMapping && (
                <SettingsStatus
                  label="Mapped drive"
                  value={<span className="font-mono">{existingMapping.driveId}</span>}
                  badge={
                    <div className="flex flex-wrap gap-2">
                      <button onClick={() => syncMutation.mutate()} disabled={syncMutation.isPending} className="btn-secondary !px-4 !py-2">
                        {syncMutation.isPending ? 'Syncing…' : 'Sync now'}
                      </button>
                      <button onClick={() => unmapMutation.mutate()} disabled={unmapMutation.isPending} className="btn-ghost !px-4 !py-2 text-danger">
                        Unmap
                      </button>
                    </div>
                  }
                />
              )}
              {syncMutation.isSuccess && (
                <p className="text-xs text-ok">
                  Sync {syncMutation.data.status === 'SUCCESS' ? 'completed' : 'failed'}: {syncMutation.data.drawingsSeen} seen,
                  {' '}{syncMutation.data.drawingsCreated} new, {syncMutation.data.revisionsCreated} new revision(s)
                  {syncMutation.data.conflictsCreated > 0 && `, ${syncMutation.data.conflictsCreated} needing review (already registered from another source)`}.
                </p>
              )}
              {syncMutation.isError && <p className="field-error">{apiErrorMessage(syncMutation.error)}</p>}
              {unmapMutation.isError && <p className="field-error">{apiErrorMessage(unmapMutation.error)}</p>}

              <div className="field-label border-t border-base-700/60 pt-4">Site and library</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Site ID" value={siteForm.siteId} onChange={(v) => setSiteForm((f) => ({ ...f, siteId: v }))} />
                <Field label="Drive ID" value={siteForm.driveId} onChange={(v) => setSiteForm((f) => ({ ...f, driveId: v }))} />
                <Field label="Folder path (optional)" value={siteForm.folderPath ?? ''} onChange={(v) => setSiteForm((f) => ({ ...f, folderPath: v }))} span2 />
              </div>

              <details className="text-sm">
                <summary className="cursor-pointer text-ink-300">Column name overrides (optional)</summary>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4">
                  <Field label="Drawing number column" value={siteForm.drawingNumberField ?? ''} onChange={(v) => setSiteForm((f) => ({ ...f, drawingNumberField: v }))} />
                  <Field label="Drawing title column" value={siteForm.drawingTitleField ?? ''} onChange={(v) => setSiteForm((f) => ({ ...f, drawingTitleField: v }))} />
                  <Field label="Discipline column" value={siteForm.disciplineField ?? ''} onChange={(v) => setSiteForm((f) => ({ ...f, disciplineField: v }))} />
                  <Field label="Building/zone column" value={siteForm.buildingOrZoneField ?? ''} onChange={(v) => setSiteForm((f) => ({ ...f, buildingOrZoneField: v }))} />
                  <Field label="Floor/level column" value={siteForm.floorOrLevelField ?? ''} onChange={(v) => setSiteForm((f) => ({ ...f, floorOrLevelField: v }))} />
                  <Field label="Revision number column" value={siteForm.revisionNumberField ?? ''} onChange={(v) => setSiteForm((f) => ({ ...f, revisionNumberField: v }))} />
                  <Field label="Approval status column" value={siteForm.statusField ?? ''} onChange={(v) => setSiteForm((f) => ({ ...f, statusField: v }))} />
                  <Field label="Issue date column" value={siteForm.issueDateField ?? ''} onChange={(v) => setSiteForm((f) => ({ ...f, issueDateField: v }))} />
                </div>
              </details>

              {mapMutation.isError && <p className="field-error">{apiErrorMessage(mapMutation.error)}</p>}
            </div>
          )}
        </SettingsSection>
      </SettingsLayout>
    </>
  );
}

function stripEmpty(form: SharePointProjectSiteConfig): SharePointProjectSiteConfig {
  const entries = Object.entries(form).filter(([, v]) => typeof v === 'string' && v.trim().length > 0);
  return Object.fromEntries(entries) as unknown as SharePointProjectSiteConfig;
}

function Field({ label, value, onChange, span2 }: { label: string; value: string; onChange: (v: string) => void; span2?: boolean }) {
  return (
    <div className={span2 ? 'sm:col-span-2' : ''}>
      <label className="field-label">{label}</label>
      <input className="field-input" value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}
