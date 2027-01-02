import { AnimatedButton } from '../../components/ui/AnimatedIcon';
import aTrash from 'react-useanimations/lib/trash2';
import { alertDialog } from '../../store/confirm.store';
import { confirmDialog } from '../../store/confirm.store';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../../components/layout/PageHeader';
import { BimModelUploadModal } from '../../components/bim-viewer/BimModelUploadModal';
import {
  listBimModels, reprocessModel, deleteBimModel, bulkDeleteBimModels, getIfcDownloadUrl, type BimModel,
} from '../../lib/api/bim.api';
import { stageLabel } from '../../components/bim-viewer/model-edits';
import { apiErrorMessage, bulkDeleteNote } from '../../lib/api/client';
import { PageTabs, captureTabs } from '../../components/layout/PageTabs';
import { Listbox } from '../../components/ui/Listbox';
import { getHierarchy } from '../../lib/api/projects.api';
import { setModelContext } from '../../lib/api/reality.api';
import { projectKeys, bimModelKeys } from '../../lib/query-keys';
import { REALITY_EYEBROW } from '../../lib/reality';
import { useProjectAccess } from '../../lib/hooks/use-project-access';

const STATUS_LABEL: Record<BimModel['status'], string> = {
  pending: 'Queued',
  processing: 'Processing',
  ready: 'Ready',
  failed: 'Failed',
};

const STATUS_COLOR: Record<BimModel['status'], string> = {
  pending: 'bg-base-800 text-ink-100',
  processing: 'bg-blueprint-muted text-blueprint',
  ready: 'bg-ok/10 text-ok',
  failed: 'bg-danger/10 text-danger',
};

// Imported, but with no 3D view to open.
const isBlocked = (m: { status: string; viewable?: boolean }) => m.status === 'ready' && m.viewable === false;
const blockingWarning = (warnings?: string[] | null) => warnings?.find((w) => w.includes('cannot be opened in the viewer'));
// The warning already shown openly is not repeated in the list.
const otherWarnings = (m: { status: string; viewable?: boolean; warnings?: string[] | null }) =>
  (m.warnings ?? []).filter((w) => !(isBlocked(m) && w === blockingWarning(m.warnings)));

export default function BimModelsPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const queryClient = useQueryClient();
  const [uploadOpen, setUploadOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const modelsQuery = useQuery({
    queryKey: bimModelKeys.list(projectId),
    queryFn: () => listBimModels(projectId!),
    enabled: Boolean(projectId),
    // Poll while anything is still pending/processing so progress bars and
    // status badges update without a manual refresh; stops polling once
    // every model has settled into ready/failed.
    refetchInterval: (query) => {
      const models = query.state.data ?? [];
      const anyActive = models.some((m) => m.status === 'pending' || m.status === 'processing');
      return anyActive ? 2000 : false;
    },
  });

  const hierarchyQuery = useQuery({ queryKey: projectKeys.hierarchy(projectId), queryFn: () => getHierarchy(projectId!), enabled: Boolean(projectId) });
  const can = useProjectAccess(projectId);
  const contextMutation = useMutation({
    mutationFn: ({ modelId, ...body }: { modelId: string; buildingId: string | null; levelId: string | null }) => setModelContext(projectId!, modelId, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: bimModelKeys.list(projectId) }),
  });

  async function handleReprocess(modelId: string) {
    if (!projectId) return;
    try {
      await reprocessModel(projectId, modelId);
      queryClient.invalidateQueries({ queryKey: bimModelKeys.list(projectId) });
    } catch (err) {
      void alertDialog(apiErrorMessage(err), "Couldn't reprocess the model");
    }
  }

  async function handleDownload(modelId: string) {
    if (!projectId) return;
    try {
      const { url } = await getIfcDownloadUrl(projectId, modelId);
      window.location.assign(url);
    } catch (err) {
      void alertDialog(apiErrorMessage(err), "Couldn't download the IFC file");
    }
  }

  const deleteMutation = useMutation({
    mutationFn: (modelId: string) => deleteBimModel(projectId!, modelId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: bimModelKeys.list(projectId) }),
  });

  const [bulkNote, setBulkNote] = useState<string | null>(null);
  const bulkDeleteMutation = useMutation({
    mutationFn: () => bulkDeleteBimModels(projectId!, [...selectedIds]),
    onMutate: () => setBulkNote(null),
    onSuccess: (result) => {
      setBulkNote(bulkDeleteNote(result, (id) => modelsQuery.data?.find((m) => m.id === id)?.name));
      queryClient.invalidateQueries({ queryKey: bimModelKeys.list(projectId) });
      setSelectedIds(new Set());
    },
  });

  if (!projectId) return null;

  const models = modelsQuery.data ?? [];
  const parentVersion = (m: BimModel) => models.find((x) => x.id === m.parentModelId)?.version ?? null;
  const allSelected = models.length > 0 && selectedIds.size === models.length;

  return (
    <>
      <PageHeader
        tabs={<PageTabs label="Reality Capture" tabs={captureTabs(projectId ?? '')} />}
        eyebrow={REALITY_EYEBROW}
        title="BIM Models"
        actions={
          can.bimCreate && (
            <button className="btn-primary" onClick={() => setUploadOpen(true)}>
              Upload IFC model
            </button>
          )
        }
      />

      <div className="p-4 sm:p-6">
        {modelsQuery.isError && (
          <p role="status" className="mb-4 text-sm text-warn">
            {modelsQuery.data?.some((m) => m.status === 'pending' || m.status === 'processing')
              ? 'The server is slow to answer. Your model is still processing; this page keeps checking.'
              : `Couldn't load the models: ${apiErrorMessage(modelsQuery.error)}`}
          </p>
        )}
        {modelsQuery.isLoading && <p className="text-sm text-ink-500">Loading…</p>}

        {modelsQuery.isSuccess && models.length === 0 && (
          <div className="rounded-lg border border-dashed border-base-600 p-10 text-center text-sm text-ink-500">
            No BIM models yet. Upload an IFC file to get started.
          </div>
        )}

        {models.length > 0 && (
          <div className="flex items-center gap-4 mb-4">
            <label className="flex items-center gap-2 text-xs text-ink-500">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={() => setSelectedIds(allSelected ? new Set() : new Set(models.map((m) => m.id)))}
              />
              Select all
            </label>
            {selectedIds.size > 0 && (
              <>
                <span className="text-sm font-medium">{selectedIds.size} selected</span>
                {can.bimDelete && (
                  <AnimatedButton animation={aTrash} interaction="hover"
                    onClick={async () => { if (await confirmDialog(`Delete ${selectedIds.size} model(s) and every element extracted from them? This cannot be undone.`)) bulkDeleteMutation.mutate(); }}
                    disabled={bulkDeleteMutation.isPending}
                    className="btn-danger !px-4 !py-2 text-sm ml-auto"
                  >
                    {bulkDeleteMutation.isPending ? 'Deleting…' : 'Delete selected'}
                  </AnimatedButton>
                )}
              </>
            )}
            {bulkDeleteMutation.isError && <span className="text-xs text-danger">{apiErrorMessage(bulkDeleteMutation.error)}</span>}
            {bulkNote && <span className="text-xs text-danger">{bulkNote}</span>}
          </div>
        )}

        <ul className="space-y-4">
          {models.map((model) => (
            <li key={model.id} className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-base-600 p-4">
              <div className="flex items-center gap-4 flex-1 min-w-0">
                <input
                  type="checkbox"
                  aria-label={`Select ${model.name}`}
                  checked={selectedIds.has(model.id)}
                  onChange={() => setSelectedIds((prev) => {
                    const next = new Set(prev);
                    if (next.has(model.id)) next.delete(model.id); else next.add(model.id);
                    return next;
                  })}
                />
                <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium break-all">{model.name}</span>
                  <span className={`rounded px-2 py-0 text-xs ${isBlocked(model) ? 'bg-danger/15 text-danger' : STATUS_COLOR[model.status]}`}>
                    {isBlocked(model) ? 'Not viewable' : STATUS_LABEL[model.status]}
                  </span>
                  {(model.version ?? 1) > 1 && (
                    <span className="rounded bg-base-800 px-2 py-0 text-xs text-ink-300">
                      {`v${model.version}${parentVersion(model) ? ` · edited from v${parentVersion(model)}` : ' · edited'}`}
                    </span>
                  )}
                </div>
                {model.editNote && <p className="mt-2 break-words text-xs text-ink-300">{model.editNote}</p>}
                {model.editReport && (
                  <details className="mt-2 text-xs text-ink-500">
                    <summary className="cursor-pointer">
                      {`${model.editReport.applied} change${model.editReport.applied === 1 ? '' : 's'} applied`}
                      {model.editReport.skipped > 0 ? `, ${model.editReport.skipped} not applied` : ''}
                    </summary>
                    <ul className="mt-2 space-y-2">
                      {model.editReport.outcomes.map((o) => (
                        <li key={o.index} className={o.applied ? 'text-ink-300' : 'text-danger'}>
                          <span className="font-mono">{o.guid}</span>: {o.message}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                {model.status === 'processing' && (
                  <div className="mt-2 w-full max-w-xs">
                    <div className="h-1.5 w-full rounded-full bg-base-700">
                      <div
                        className="h-1.5 rounded-full bg-blueprint animate-pulse motion-reduce:animate-none transition-all"
                        style={{ width: `${model.processingProgress}%` }}
                      />
                    </div>
                    <p className="mt-2 text-xs text-ink-500">
                      {model.processingStage ? stageLabel(model.processingStage) : 'Starting…'} · {model.processingProgress}%
                    </p>
                  </div>
                )}
                {model.status === 'failed' && can.bimEdit && (
                  <p className="mt-2 text-xs text-danger"><span className="font-semibold">Import failed.</span> {model.processingError}</p>
                )}
                {model.status === 'ready' && (
                  <p className="mt-2 text-xs text-ink-500">{model.elementCount} elements</p>
                )}
                {isBlocked(model) && (
                  <p role="alert" className="mt-2 break-words text-xs text-danger">
                    <span className="font-semibold">No 3D view. </span>
                    {blockingWarning(model.warnings) ?? 'This model cannot be opened in the viewer. Delete it and upload it again.'}
                  </p>
                )}
                {model.status === 'ready' && otherWarnings(model).length > 0 && (
                  <details className="mt-2 text-xs">
                    <summary className="cursor-pointer text-warn">
                      {model.elementsSkipped
                        ? `Partially imported: ${model.elementsSkipped} element${model.elementsSkipped === 1 ? '' : 's'} missing`
                        : `Imported with ${otherWarnings(model).length} warning${otherWarnings(model).length === 1 ? '' : 's'}`}
                    </summary>
                    <ul className="mt-2 max-h-48 space-y-2 overflow-y-auto text-ink-300">
                      {otherWarnings(model).map((w, i) => <li key={i} className="break-words">{w}</li>)}
                    </ul>
                  </details>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-500">
                  <Listbox aria-label={`Building of ${model.name}`} className="field-input !py-2 !text-xs w-44" value={model.buildingId ?? ''}
                    onChange={(e) => contextMutation.mutate({ modelId: model.id, buildingId: e.target.value || null, levelId: null })}>
                    <option value="">No building set</option>
                    {(hierarchyQuery.data ?? []).map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
                  </Listbox>
                  {model.buildingId && (
                    <Listbox aria-label={`Floor of ${model.name}`} className="field-input !py-2 !text-xs w-44" value={model.levelId ?? ''}
                      onChange={(e) => contextMutation.mutate({ modelId: model.id, buildingId: model.buildingId ?? null, levelId: e.target.value || null })}>
                      <option value="">Whole building</option>
                      {((hierarchyQuery.data ?? []).find((h) => h.id === model.buildingId)?.levels ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                    </Listbox>
                  )}
                </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {isBlocked(model) && (
                  <button className="btn-secondary" disabled title="No 3D view was built for this model">Open viewer</button>
                )}
                {model.status === 'ready' && !isBlocked(model) && (
                  <Link to={`/projects/${projectId}/reality?model=${model.id}`} className="btn-secondary">
                    Compare with site
                  </Link>
                )}
                {model.status === 'ready' && !isBlocked(model) && (
                  <Link to={`/projects/${projectId}/bim/${model.id}`} className="btn-secondary">
                    Open viewer
                  </Link>
                )}
                {model.status === 'ready' && (
                  <button className="btn-secondary" onClick={() => handleDownload(model.id)}>
                    Download IFC
                  </button>
                )}
                {model.status === 'failed' && can.bimEdit && (
                  <button className="btn-secondary" onClick={() => handleReprocess(model.id)}>
                    Retry
                  </button>
                )}
                {can.bimDelete && (
                  <AnimatedButton animation={aTrash} interaction="hover"
                    onClick={async () => { if (await confirmDialog(`Delete "${model.name}" and every element extracted from it? This cannot be undone.`)) deleteMutation.mutate(model.id); }}
                    disabled={deleteMutation.isPending}
                    className="btn-secondary !text-danger"
                  >
                    Delete
                  </AnimatedButton>
                )}
              </div>
            </li>
          ))}
        </ul>
        {contextMutation.isError && <p className="field-error mt-2">{apiErrorMessage(contextMutation.error)}</p>}
        {modelsQuery.isError && (
          <div role="alert" className="mt-4 panel p-6 text-center space-y-4">
            <p className="text-sm text-danger">Models could not be loaded. {apiErrorMessage(modelsQuery.error)}</p>
            <button className="btn-secondary !py-2" onClick={() => modelsQuery.refetch()}>Try again</button>
          </div>
        )}
        {deleteMutation.isError && <p className="field-error mt-2">{apiErrorMessage(deleteMutation.error)}</p>}
      </div>

      <BimModelUploadModal open={uploadOpen} onClose={() => setUploadOpen(false)} projectId={projectId} />
    </>
  );
}
