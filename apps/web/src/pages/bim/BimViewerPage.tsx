import { useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams, Link, useNavigate } from 'react-router-dom';
import { Listbox } from '../../components/ui/Listbox';
import { useQuery } from '@tanstack/react-query';
import { BimViewer, type BimViewerHandle } from '../../components/bim-viewer/BimViewer';
import { SpatialTree } from '../../components/bim-viewer/SpatialTree';
import { ElementList } from '../../components/bim-viewer/ElementList';
import { PropertyPanel } from '../../components/bim-viewer/PropertyPanel';
import { ProgressPanel } from '../../components/bim-viewer/ProgressPanel';
import { ElementSearch } from '../../components/bim-viewer/ElementSearch';
import { IssueFormModal } from '../../components/issues/IssueFormModal';
import { getModelViewerData, getModelHierarchy, getElementByGuid, listBimModels, getElementStatusMap, getIfcDownloadUrl, CONSTRUCTION_STATUS_COLORS, type BimElementDetail } from '../../lib/api/bim.api';
import { ElementEditor } from '../../components/bim-viewer/ElementEditor';
import { PendingChangesBar } from '../../components/bim-viewer/PendingChangesBar';
import { useModelEdits } from '../../components/bim-viewer/model-edits';
import { apiErrorMessage } from '../../lib/api/client';
import { alertDialog } from '../../store/confirm.store';
import { getAssignableMembers, getHierarchy } from '../../lib/api/projects.api';
import { uploadIssueScreenshot } from '../../lib/api/issues.api';
import type { CameraVector } from '../../components/bim-viewer/BimViewer';
import { useDocumentTitle } from '../../lib/hooks/use-document-title';
import { ThemeToggle } from '../../components/ui/ThemeToggle';
import { projectKeys, bimModelKeys } from '../../lib/query-keys';

export default function BimViewerPage() {
  const { projectId, modelId } = useParams<{ projectId: string; modelId: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const jumpToGuid = searchParams.get('guid');
  const viewerRef = useRef<BimViewerHandle>(null);
  const [selectedGuid, setSelectedGuid] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [raiseIssueOpen, setRaiseIssueOpen] = useState(false);
  const [jumpApplied, setJumpApplied] = useState(false);
  const [cameraJumpApplied, setCameraJumpApplied] = useState(false);
  const [modelReady, setModelReady] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<'tree' | 'list' | 'progress'>('tree');
  const [showStatusOverlay, setShowStatusOverlay] = useState(false);
  // Phone layout: the side panels open as sheets over the 3D view.
  const [treeOpen, setTreeOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const modelEdits = useModelEdits(modelId);
  const [editMode, setEditMode] = useState(() => modelEdits.edits.length > 0);
  const [downloading, setDownloading] = useState(false);
  const [capturedView, setCapturedView] = useState<{
    modelId: string;
    cameraPosition: CameraVector;
    cameraTarget: CameraVector;
    screenshotStorageKey: string | null;
  } | null>(null);

  const modelsQuery = useQuery({
    queryKey: bimModelKeys.list(projectId),
    queryFn: () => listBimModels(projectId!),
    enabled: Boolean(projectId),
  });
  const currentModel = modelsQuery.data?.find((m) => m.id === modelId);
  const modelName = currentModel?.name;
  // Every version of this model (the upload and the versions saved from it).
  const rootId = currentModel?.rootModelId ?? currentModel?.id;
  const versions = (modelsQuery.data ?? [])
    .filter((m) => rootId && (m.id === rootId || m.rootModelId === rootId))
    .sort((a, b) => (b.version ?? 1) - (a.version ?? 1));
  useDocumentTitle(modelName ? `BIM Viewer: ${modelName}` : undefined);

  const viewerDataQuery = useQuery({
    queryKey: ['bim-viewer-data', projectId, modelId],
    queryFn: () => getModelViewerData(projectId!, modelId!),
    enabled: Boolean(projectId && modelId),
  });

  const hierarchyQuery = useQuery({
    queryKey: ['bim-hierarchy', projectId, modelId],
    queryFn: () => getModelHierarchy(projectId!, modelId!),
    enabled: Boolean(projectId && modelId),
  });

  // F2 colour-coded overlay: only fetched once the model has loaded (needs
  // guidsToModelIdMap, which needs a loaded FragmentsModel) and the
  // overlay toggle is on. Refetches (and the effect below reapplies it)
  // whenever a status is saved elsewhere, via this same query key.
  const statusMapQuery = useQuery({
    queryKey: ['bim-element-status-map', projectId, modelId],
    queryFn: () => getElementStatusMap(projectId!, modelId!),
    enabled: Boolean(projectId && modelId) && showStatusOverlay,
  });

  useEffect(() => {
    if (!modelReady) return;
    if (!showStatusOverlay || !statusMapQuery.data) {
      viewerRef.current?.clearStatusOverlay();
      return;
    }
    const byStatus = new Map<string, string[]>();
    for (const row of statusMapQuery.data) {
      const status = row.constructionStatus ?? 'not_started';
      if (!byStatus.has(status)) byStatus.set(status, []);
      byStatus.get(status)!.push(row.ifcGuid);
    }
    const groups = [...byStatus.entries()].map(([status, guids]) => ({
      guids, color: CONSTRUCTION_STATUS_COLORS[status] ?? CONSTRUCTION_STATUS_COLORS.not_started,
    }));
    viewerRef.current?.applyStatusOverlay(groups);
  }, [modelReady, showStatusOverlay, statusMapQuery.data]);

  const deletedGuids = modelEdits.edits.filter((e) => e.op === 'deleteElement').map((e) => e.guid).join(',');
  useEffect(() => {
    if (!modelReady) return;
    viewerRef.current?.setHiddenGuids(editMode && deletedGuids ? deletedGuids.split(',') : []);
  }, [modelReady, editMode, deletedGuids]);

  const elementQuery = useQuery({
    queryKey: ['bim-element-by-guid', projectId, modelId, selectedGuid],
    queryFn: () => getElementByGuid(projectId!, modelId!, selectedGuid!),
    enabled: Boolean(projectId && modelId && selectedGuid),
  });

  const membersQuery = useQuery({
    queryKey: projectKeys.assignableMembers(projectId),
    queryFn: () => getAssignableMembers(projectId!),
    enabled: Boolean(projectId) && raiseIssueOpen,
  });

  const projectHierarchyQuery = useQuery({
    queryKey: projectKeys.hierarchy(projectId),
    queryFn: () => getHierarchy(projectId!),
    enabled: Boolean(projectId) && raiseIssueOpen,
  });

  // Jump straight to an element when arriving from a pin or issue's "View in
  // 3D" link. Retried with a short delay because the fragments model can
  // still be loading in BimViewer when this effect first fires.
  useEffect(() => {
    if (jumpApplied || !jumpToGuid) return;
    if (viewerDataQuery.data?.status !== 'ready' || !viewerDataQuery.data.fragmentsUrl) return;

    let cancelled = false;
    let attempts = 0;
    const tryApply = async () => {
      if (cancelled) return;
      const ok = await viewerRef.current?.selectByGuid(jumpToGuid);
      if (ok) {
        setSelectedGuid(jumpToGuid);
        setSelectedNodeId(null);
        setJumpApplied(true);
        return;
      }
      attempts += 1;
      if (attempts < 15) setTimeout(tryApply, 300);
    };
    tryApply();
    return () => {
      cancelled = true;
    };
  }, [jumpToGuid, jumpApplied, viewerDataQuery.data]);

  // Restore the exact camera view an issue was raised from, if the link
  // that brought us here encoded one (see IssueDetail's "view in 3D" link).
  // Gated on modelReady (fired by BimViewer after its own initial
  // fit-to-model has already run) rather than a guessed delay, so this
  // reliably applies last instead of racing the load sequence's own
  // positioning.
  useEffect(() => {
    if (cameraJumpApplied || !modelReady) return;
    const cx = searchParams.get('cx');
    const cy = searchParams.get('cy');
    const cz = searchParams.get('cz');
    const tx = searchParams.get('tx');
    const ty = searchParams.get('ty');
    const tz = searchParams.get('tz');
    if ([cx, cy, cz, tx, ty, tz].some((v) => v === null)) return;

    viewerRef.current?.setCameraState({
      position: { x: Number(cx), y: Number(cy), z: Number(cz) },
      target: { x: Number(tx), y: Number(ty), z: Number(tz) },
    });
    setCameraJumpApplied(true);
  }, [searchParams, cameraJumpApplied, modelReady]);

  async function handleRaiseIssue() {
    const cameraState = viewerRef.current?.getCameraState();
    if (!cameraState || !modelId) {
      setCapturedView(null);
      setRaiseIssueOpen(true);
      return;
    }
    const screenshotDataUrl = viewerRef.current?.getScreenshotDataUrl() ?? null;
    // Open immediately with position/target: don't make the user wait on
    // the screenshot upload before they can start filling out the form.
    // The upload result attaches itself once it resolves.
    setCapturedView({
      modelId,
      cameraPosition: cameraState.position,
      cameraTarget: cameraState.target,
      screenshotStorageKey: null,
    });
    setRaiseIssueOpen(true);
    if (screenshotDataUrl && projectId) {
      const storageKey = await uploadIssueScreenshot(projectId, screenshotDataUrl);
      setCapturedView((prev) => (prev ? { ...prev, screenshotStorageKey: storageKey } : prev));
    }
  }

  function handleSelectFromViewer(guid: string | null) {
    setSelectedGuid(guid);
    setSelectedNodeId(null);
  }

  async function handleDownloadIfc() {
    if (!projectId || !modelId) return;
    setDownloading(true);
    try {
      const { url } = await getIfcDownloadUrl(projectId, modelId);
      window.location.assign(url);
    } catch (err) {
      void alertDialog(apiErrorMessage(err), "Couldn't download the IFC file");
    } finally {
      setDownloading(false);
    }
  }

  function handleSelectFromChangeList(guid: string) {
    setSelectedNodeId(null);
    setSelectedGuid(guid);
    setDetailsOpen(true);
    viewerRef.current?.selectByGuid(guid);
  }

  function handleSelectFromTree(node: { id: string; ifcGuid: string; name: string | null }) {
    setSelectedNodeId(node.id);
    setSelectedGuid(node.ifcGuid);
    setTreeOpen(false);
    setDetailsOpen(true);
  }

  function handleSelectFromSearch(element: BimElementDetail) {
    setSelectedNodeId(null);
    setSelectedGuid(element.ifcGuid);
    setTreeOpen(false);
    viewerRef.current?.selectByGuid(element.ifcGuid);
  }

  if (!projectId || !modelId) return null;

  const ready = viewerDataQuery.data?.status === 'ready' && Boolean(viewerDataQuery.data.fragmentsUrl);
  const selectedLabel = elementQuery.data ? (elementQuery.data.ifcName ?? elementQuery.data.ifcType.replace('IFC', '')) : null;

  return (
    <div className="flex h-[100dvh] flex-col">
      <div className="shrink-0 border-b border-base-600 bg-base-950 px-2 py-2 text-ink-100 sm:px-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2 sm:gap-4">
            <Link to={`/projects/${projectId}/bim`} className="shrink-0 text-sm text-ink-500 hover:text-ink-100">
              Back to models
            </Link>
            <h1 className="min-w-0 break-words font-medium text-base">{modelName ?? 'Model'}</h1>
            {versions.length > 1 && (
              <Listbox
                id="bim-version" aria-label="Version" className="field-input !py-0 text-xs"
                value={modelId}
                onChange={(e) => { if (e.target.value !== modelId) navigate(`/projects/${projectId}/bim/${e.target.value}`); }}
              >
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>{`v${v.version ?? 1}${v.parentModelId ? '' : ' (uploaded)'}${v.status !== 'ready' ? ` · ${v.status}` : ''}`}</option>
                ))}
              </Listbox>
            )}
          </div>
          <ThemeToggle />
        </div>
        {ready && (
          <div className="mt-2 flex items-center gap-2 overflow-x-auto pb-2 sm:gap-4 [&>*]:shrink-0">
            <ElementSearch projectId={projectId} modelId={modelId} onSelect={handleSelectFromSearch} />
            <button
              className={showStatusOverlay ? 'btn-primary' : 'btn-secondary'} onClick={() => setShowStatusOverlay((v) => !v)} title="Colour-code every element by construction status"
            >
              {showStatusOverlay ? 'Hide progress overlay' : 'Show progress overlay'}
            </button>
            <button className="btn-secondary" onClick={() => viewerRef.current?.fitToModel()}>
              Fit to model
            </button>
            <button
              className={editMode ? 'btn-secondary !border-warn !text-warn' : 'btn-secondary'}
              aria-pressed={editMode}
              onClick={() => { setEditMode((v) => !v); if (!editMode) setDetailsOpen(true); }}
              title="Edit element data, delete, move or change type; saved as a new version"
            >
              {editMode ? 'Stop editing' : 'Edit model'}
            </button>
            <button className="btn-secondary" onClick={handleDownloadIfc} disabled={downloading} title="Download this version's IFC file">
              {downloading ? 'Preparing…' : 'Download IFC'}
            </button>
          </div>
        )}
        {currentModel?.parentModelId && currentModel.editNote && (
          <p className="mt-2 break-words text-xs text-ink-500">Version note: {currentModel.editNote}</p>
        )}
      </div>

      <div className="relative flex flex-1 overflow-hidden">
        <aside
          className={`${treeOpen ? 'fixed inset-x-0 bottom-0 z-40 flex h-[75dvh] rounded-t-card shadow-xl' : 'hidden'} flex-col overflow-hidden border-r border-base-600 bg-base-950 text-ink-100 md:static md:z-auto md:flex md:h-auto md:w-72 md:shrink-0 md:rounded-none md:shadow-none`}
          aria-label="Model tree"
        >
          <div className="flex items-center justify-between border-b border-base-600 px-4 py-2 md:hidden">
            <span className="text-sm font-semibold">Model</span>
            <button type="button" className="text-sm text-ink-500" onClick={() => setTreeOpen(false)}>Close</button>
          </div>
          <div className="flex shrink-0 border-b border-base-600 text-xs font-medium">
            <button
              type="button"
              onClick={() => setSidebarTab('tree')}
              className={`flex-1 px-4 py-2 ${sidebarTab === 'tree' ? 'border-b-2 border-blueprint text-blueprint font-semibold' : 'border-b-2 border-transparent text-ink-500 hover:text-ink-100'}`}
            >
              Spatial tree
            </button>
            <button
              type="button"
              onClick={() => setSidebarTab('list')}
              className={`flex-1 px-4 py-2 ${sidebarTab === 'list' ? 'border-b-2 border-blueprint text-blueprint font-semibold' : 'border-b-2 border-transparent text-ink-500 hover:text-ink-100'}`}
            >
              All elements
            </button>
            <button
              type="button"
              onClick={() => setSidebarTab('progress')}
              className={`flex-1 px-4 py-2 ${sidebarTab === 'progress' ? 'border-b-2 border-blueprint text-blueprint font-semibold' : 'border-b-2 border-transparent text-ink-500 hover:text-ink-100'}`}
            >
              Progress
            </button>
          </div>
          <div className="flex-1 overflow-hidden">
            {sidebarTab === 'tree' ? (
              <div className="h-full overflow-y-auto">
                {hierarchyQuery.isLoading && <p className="p-4 text-sm text-ink-500">Loading hierarchy…</p>}
                {hierarchyQuery.data && (
                  <SpatialTree
                    nodes={hierarchyQuery.data}
                    selectedId={selectedNodeId}
                    onSelect={handleSelectFromTree}
                  />
                )}
              </div>
            ) : sidebarTab === 'list' ? (
              <ElementList
                projectId={projectId}
                modelId={modelId}
                selectedGuid={selectedGuid}
                onSelect={(el) => { handleSelectFromSearch(el); setDetailsOpen(true); }}
              />
            ) : (
              <ProgressPanel projectId={projectId} />
            )}
          </div>
        </aside>

        <main className="relative min-w-0 flex-1 bg-base-900">
          {viewerDataQuery.isLoading && (
            <div className="flex h-full items-center justify-center text-sm text-ink-500">Loading…</div>
          )}
          {viewerDataQuery.data && viewerDataQuery.data.status !== 'ready' && (
            <div className="flex h-full items-center justify-center p-4 text-center text-sm text-ink-500">
              Model is still {viewerDataQuery.data.status}. Come back once processing finishes.
            </div>
          )}
          {viewerDataQuery.data?.status === 'ready' && !viewerDataQuery.data.fragmentsUrl && (
            <div className="flex h-full items-center justify-center p-4 text-center text-sm text-danger">
              {viewerDataQuery.data.processingError ?? 'No viewer geometry is available for this model.'}
            </div>
          )}
          {ready && (
            <BimViewer
              ref={viewerRef}
              fragmentsUrl={viewerDataQuery.data!.fragmentsUrl!}
              onSelect={handleSelectFromViewer}
              onModelReady={() => setModelReady(true)}
            />
          )}

          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30 space-y-2 p-2 sm:p-4">
            {editMode && modelName && (
              <PendingChangesBar
                projectId={projectId}
                modelId={modelId}
                modelName={modelName}
                edits={modelEdits.edits}
                onRemoveAt={modelEdits.removeAt}
                onClear={modelEdits.clear}
                onSelectGuid={handleSelectFromChangeList}
              />
            )}
            <div className="pointer-events-auto flex items-center justify-between gap-2 md:hidden">
              <button type="button" className="btn-secondary text-sm" onClick={() => { setTreeOpen(true); setDetailsOpen(false); }}>
                Model tree
              </button>
              <button type="button" className="btn-secondary min-w-0 truncate text-sm" onClick={() => { setDetailsOpen(true); setTreeOpen(false); }}>
                {selectedLabel ? `Details: ${selectedLabel}` : 'Details'}
              </button>
            </div>
          </div>
        </main>

        <aside
          className={`${detailsOpen ? 'fixed inset-x-0 bottom-0 z-40 block h-[80dvh] rounded-t-card shadow-xl' : 'hidden'} overflow-y-auto border-l border-base-600 bg-base-950 text-ink-100 md:static md:z-auto md:block md:h-auto md:w-80 md:shrink-0 md:rounded-none md:shadow-none ${editMode ? 'lg:w-96' : ''}`}
          aria-label="Element details"
        >
          <div className="sticky top-0 z-10 flex items-center justify-between border-b border-base-600 bg-base-950 px-4 py-2 md:hidden">
            <span className="min-w-0 truncate text-sm font-semibold">{selectedLabel ?? 'Details'}</span>
            <button type="button" className="text-sm text-ink-500" onClick={() => setDetailsOpen(false)}>Close</button>
          </div>
          <PropertyPanel
            element={elementQuery.data ?? null}
            loading={elementQuery.isFetching}
            projectId={projectId}
            onRaiseIssue={handleRaiseIssue}
            editSlot={editMode && elementQuery.data ? (
              <ElementEditor
                key={elementQuery.data.id}
                element={elementQuery.data}
                projectId={projectId}
                modelId={modelId}
                edits={modelEdits.edits}
                onAdd={modelEdits.add}
                onRemoveWhere={modelEdits.removeWhere}
              />
            ) : undefined}
          />
        </aside>
      </div>

      {elementQuery.data && (
        <IssueFormModal
          open={raiseIssueOpen}
          onClose={() => { setRaiseIssueOpen(false); setCapturedView(null); }}
          projectId={projectId}
          members={membersQuery.data ?? []}
          hierarchy={projectHierarchyQuery.data ?? []}
          defaultElementId={elementQuery.data.id}
          defaultElementName={elementQuery.data.ifcName ?? elementQuery.data.ifcType.replace('IFC', '')}
          viewState={capturedView ?? undefined}
        />
      )}
    </div>
  );
}
