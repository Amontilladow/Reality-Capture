import { AnimatedButton } from '../../components/ui/AnimatedIcon';
import aTrash from 'react-useanimations/lib/trash2';
import { confirmDialog } from '../../store/confirm.store';
import { useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../../components/layout/PageHeader';
import { DrawingViewer } from '../../components/drawing/DrawingViewer';
import { DrawingUploadModal } from '../../components/drawing/DrawingUploadModal';
import { PinPanel } from '../../components/drawing/PinPanel';
import {
  listDrawings, getDrawing, createPin, getPins, deleteDrawing, bulkDeleteDrawings, type Drawing, type Pin,
} from '../../lib/api/drawings.api';
import { getHierarchy, updateLocation, getMembers } from '../../lib/api/projects.api';
import { Input, SelectField } from '../../components/ui/Field';
import { HelpLink } from '../../components/help/HelpLink';
import { Listbox } from '../../components/ui/Listbox';
import { apiErrorMessage } from '../../lib/api/client';
import { UploadIcon } from '../../components/ui/icons';
import { DrawingGroupList } from '../../components/drawing/DrawingGroupList';
import { useDrawingBrowser } from '../../lib/drawing-groups';
import { PageTabs, issueTabs } from '../../components/layout/PageTabs';
import { projectKeys, drawingKeys, pinKeys } from '../../lib/query-keys';
import { useProjectAccess } from '../../lib/hooks/use-project-access';

export default function FloorPlanViewer() {
  const { projectId } = useParams<{ projectId: string }>();
  const queryClient = useQueryClient();
  // Deep-link support (e.g. from IssueDetail.tsx's "view on floor plan"
  // link): /projects/:id/drawings?drawingId=X&pinId=Y. drawingId can be
  // read straight into initial state, same as IssuesPage.tsx's own
  // ?issueId= pattern; pinId can't resolve until pinsQuery.data loads;
  // PinPanel needs the full Pin object, not just an id; so that part is
  // handled by the effect below instead.
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(searchParams.get('drawingId'));
  const [uploadOpen, setUploadOpen] = useState(false);
  const [placingMode, setPlacingMode] = useState(false);
  const [movingPin, setMovingPin] = useState<Pin | null>(null);
  const [openPin, setOpenPin] = useState<Pin | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [numPages, setNumPages] = useState(1);
  // Who a newly-placed pin's auto-created Issue is assigned to; lets
  // someone walking a site drop several pins in a row all pre-assigned to
  // the same person, without opening each pin's panel afterward.
  const [newPinAssignee, setNewPinAssignee] = useState('');

  // ── Sidebar grouping/filtering (building → level, plus a title search and
  // an optional drawing-type filter): all client-side against the one
  // full listDrawings() fetch below, never re-fetched per filter change.
  const [buildingFilter, setBuildingFilter] = useState('');
  const [levelFilter, setLevelFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [titleSearch, setTitleSearch] = useState('');

  const membersQuery = useQuery({
    queryKey: projectKeys.members(projectId),
    queryFn: () => getMembers(projectId!),
    enabled: Boolean(projectId),
  });

  const drawingsQuery = useQuery({
    queryKey: drawingKeys.list(projectId),
    queryFn: () => listDrawings(projectId!),
    enabled: Boolean(projectId),
  });

  const hierarchyQuery = useQuery({
    queryKey: projectKeys.hierarchy(projectId),
    queryFn: () => getHierarchy(projectId!),
    enabled: Boolean(projectId),
  });

  const hierarchy = useMemo(() => hierarchyQuery.data ?? [], [hierarchyQuery.data]);

  const { filteredDrawings, groupedDrawings, levelOptions: levelOptionsForFilter } = useDrawingBrowser(
    drawingsQuery.data,
    hierarchy,
    { buildingId: buildingFilter, levelId: levelFilter, search: titleSearch, drawingType: typeFilter },
  );

  const drawingTypeOptions = useMemo(() => {
    const set = new Set<string>();
    for (const d of drawingsQuery.data ?? []) {
      if (d.drawingType) set.add(d.drawingType);
    }
    return [...set].sort();
  }, [drawingsQuery.data]);

  function selectDrawing(id: string) {
    setSelectedDrawingId(id);
    setPlacingMode(false);
    setMovingPin(null);
    setCurrentPage(1);
    setNumPages(1);
  }

  const activeDrawingId = selectedDrawingId ?? drawingsQuery.data?.[0]?.id ?? null;

  const can = useProjectAccess(projectId);
  const deleteDrawingMutation = useMutation({
    mutationFn: (drawingId: string) => deleteDrawing(projectId!, drawingId),
    onSuccess: (_data, drawingId) => {
      queryClient.invalidateQueries({ queryKey: drawingKeys.list(projectId) });
      if (selectedDrawingId === drawingId) setSelectedDrawingId(null);
    },
  });

  async function handleDeleteDrawing(drawing: Drawing) {
    if (await confirmDialog(`Delete "${drawing.title}" and unplace every pin on it? This cannot be undone.`)) {
      deleteDrawingMutation.mutate(drawing.id);
    }
  }

  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  function toggleSelected(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  const bulkDeleteDrawingsMutation = useMutation({
    mutationFn: () => bulkDeleteDrawings(projectId!, [...selectedIds]),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: drawingKeys.list(projectId) });
      if (selectedIds.has(activeDrawingId ?? '')) setSelectedDrawingId(null);
      setSelectedIds(new Set());
      setSelecting(false);
    },
  });

  const drawingQuery = useQuery({
    queryKey: drawingKeys.detail(projectId, activeDrawingId),
    queryFn: () => getDrawing(projectId!, activeDrawingId!),
    enabled: Boolean(projectId && activeDrawingId),
  });

  const pinsQuery = useQuery({
    queryKey: pinKeys.forDrawing(projectId, activeDrawingId),
    queryFn: () => getPins(projectId!, activeDrawingId!),
    enabled: Boolean(projectId && activeDrawingId),
  });

  // Floor Plans is the Issues/Snags pin workflow; a camera-location pin
  // (placed from the separate Buildlense Captures plan page, same drawing
  // backend) never shows up here, so the two pin-creation flows never mix
  // on screen even though they can share the same uploaded plan file.
  const issuePins = (pinsQuery.data ?? []).filter((p) => p.purpose !== 'camera_location');

  // Pins carry which page they were placed on; only show the ones for the
  // page currently rendered so a multi-page drawing doesn't overlay every
  // page's pins onto whichever page happens to be visible.
  const pinsForCurrentPage = issuePins.filter((p) => p.pageNumber === currentPage);

  // Resolves the ?pinId= deep link once this drawing's pins are in, jumps
  // to that pin's page, and opens its panel; then strips both params so
  // navigating elsewhere and back via the sidebar doesn't keep re-opening
  // the same pin every time.
  useEffect(() => {
    const pinId = searchParams.get('pinId');
    if (!pinId || !pinsQuery.data) return;
    const pin = pinsQuery.data.find((p) => p.locationId === pinId);
    if (!pin) return;
    setCurrentPage(pin.pageNumber);
    setOpenPin(pin);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('pinId');
      next.delete('drawingId');
      return next;
    }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinsQuery.data]);

  const createPinMutation = useMutation({
    mutationFn: (payload: { xNorm: number; yNorm: number }) =>
      createPin(projectId!, activeDrawingId!, {
        posXNorm: payload.xNorm, posYNorm: payload.yNorm, pageNumber: currentPage,
        assignedTo: newPinAssignee || undefined,
      }),
    onSuccess: (pin) => {
      queryClient.invalidateQueries({ queryKey: pinKeys.forDrawing(projectId, activeDrawingId) });
      setPlacingMode(false);
      setOpenPin(pin); // jump straight into "add the first photo" for the pin just created
    },
  });

  const moveMutation = useMutation({
    mutationFn: (payload: { xNorm: number; yNorm: number }) =>
      updateLocation(projectId!, movingPin!.locationId, { posXNorm: payload.xNorm, posYNorm: payload.yNorm }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: pinKeys.forDrawing(projectId, activeDrawingId) });
      setMovingPin(null);
    },
  });

  function handlePinClick(pin: Pin) {
    if (movingPin) return; // ignore stray clicks on other pins while repositioning
    setOpenPin(pin);
  }

  function handlePlaceClick(x: number, y: number) {
    if (movingPin) moveMutation.mutate({ xNorm: x, yNorm: y });
    else createPinMutation.mutate({ xNorm: x, yNorm: y });
  }

  function goToPage(p: number) {
    setCurrentPage(p);
    setPlacingMode(false);
    setMovingPin(null);
    setOpenPin(null);
  }

  if (!projectId) return null;

  return (
    <>
      <PageHeader
        tabs={<PageTabs label="Issues" tabs={issueTabs(projectId ?? '')} />}
        eyebrow="Project"
        title="Floor plans"
        actions={
          <>
            <HelpLink slug="opening-a-floor-plan" label="Floor plan help" />
            {can.floorPlansDelete && (drawingsQuery.data ?? []).length > 0 && (
              <button
                onClick={() => { setSelecting(!selecting); setSelectedIds(new Set()); }}
                className="btn-secondary !py-2"
              >
                {selecting ? 'Cancel' : 'Select'}
              </button>
            )}
            <button onClick={() => setUploadOpen(true)} className="btn-primary">
              <UploadIcon /> Upload plan
            </button>
          </>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 p-6">
        <div className="lg:col-span-1 space-y-4">
          {drawingsQuery.isLoading && <div className="text-sm text-ink-500">Loading…</div>}
          {deleteDrawingMutation.isError && <p className="field-error">{apiErrorMessage(deleteDrawingMutation.error)}</p>}
          {bulkDeleteDrawingsMutation.isError && <p className="field-error">{apiErrorMessage(bulkDeleteDrawingsMutation.error)}</p>}
          {drawingsQuery.isSuccess && (drawingsQuery.data ?? []).length === 0 && (
            <div className="tick-frame panel p-6 text-center text-sm text-ink-500">
              No floor plans uploaded yet.
            </div>
          )}

          {selecting && selectedIds.size > 0 && (
            <div className="flex items-center gap-2 tick-frame panel px-4 py-2">
              <span className="text-sm font-medium">{selectedIds.size} selected</span>
              <AnimatedButton animation={aTrash} interaction="hover"
                onClick={async () => { if (await confirmDialog(`Delete ${selectedIds.size} floor plan(s) and unplace every pin on them? This cannot be undone.`)) bulkDeleteDrawingsMutation.mutate(); }}
                disabled={bulkDeleteDrawingsMutation.isPending}
                className="btn-danger !px-4 !py-2 text-sm ml-auto"
              >
                {bulkDeleteDrawingsMutation.isPending ? 'Deleting…' : 'Delete selected'}
              </AnimatedButton>
            </div>
          )}

          {(drawingsQuery.data ?? []).length > 0 && (
            <div className="space-y-2">
              <Input
                label="Search"
                placeholder="Search by title…"
                value={titleSearch}
                onChange={(e) => setTitleSearch(e.target.value)}
              />
              <SelectField
                label="Building"
                value={buildingFilter}
                onChange={(e) => { setBuildingFilter(e.target.value); setLevelFilter(''); }}
              >
                <option value="">All buildings</option>
                {hierarchy.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </SelectField>
              <SelectField
                label="Level"
                value={levelFilter}
                onChange={(e) => setLevelFilter(e.target.value)}
                disabled={!buildingFilter}
              >
                <option value="">{buildingFilter ? 'All levels' : 'Pick a building first'}</option>
                {levelOptionsForFilter.map((l) => (
                  <option key={l.id} value={l.id}>{l.name}</option>
                ))}
              </SelectField>
              {drawingTypeOptions.length > 0 && (
                <SelectField
                  label="Drawing type"
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                >
                  <option value="">All drawing types</option>
                  {drawingTypeOptions.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </SelectField>
              )}
            </div>
          )}

          {drawingsQuery.isSuccess && (drawingsQuery.data ?? []).length > 0 && filteredDrawings.length === 0 && (
            <div className="text-xs text-ink-500 px-2">No floor plans match these filters.</div>
          )}

          <DrawingGroupList
            groups={groupedDrawings}
            activeDrawingId={activeDrawingId}
            onSelect={selectDrawing}
            onDelete={handleDeleteDrawing}
            selecting={selecting}
            selectedIds={selectedIds}
            onToggleSelect={toggleSelected}
          />
        </div>

        <div className="lg:col-span-3 space-y-4">
          {activeDrawingId && (
            <div className="flex items-center gap-4">
              {movingPin ? (
                <div className="flex items-center gap-2 text-xs text-blueprint">
                  <span>Click the drawing to move "{movingPin.name || 'Untitled pin'}"</span>
                  <button onClick={() => setMovingPin(null)} className="text-ink-500 hover:text-ink-100">
                    Cancel
                  </button>
                </div>
              ) : !placingMode ? (
                can.floorPlansEdit && <button onClick={() => setPlacingMode(true)} className="btn-secondary !py-2">
                  + Add pin
                </button>
              ) : (
                <div className="flex items-center gap-2 text-xs text-blueprint">
                  <span>Click on the drawing to drop a pin</span>
                  <button onClick={() => setPlacingMode(false)} className="text-ink-500 hover:text-ink-100">
                    Cancel
                  </button>
                </div>
              )}
              {!movingPin && (
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-ink-500">New pins assign to</span>
                  <Listbox aria-label="Pin assignee"
                    className="field-input w-auto !py-2 !text-xs"
                    value={newPinAssignee}
                    onChange={(e) => setNewPinAssignee(e.target.value)}
                  >
                    <option value="">Unassigned</option>
                    {(membersQuery.data ?? []).map((m) => (
                      <option key={m.userId} value={m.userId}>{[m.firstName, m.lastName].filter(Boolean).join(' ') || m.email}</option>
                    ))}
                  </Listbox>
                </div>
              )}
              {numPages > 1 && (
                <div className="flex items-center gap-2 text-xs text-ink-300">
                  <button
                    onClick={() => goToPage(Math.max(1, currentPage - 1))}
                    disabled={currentPage <= 1}
                    className="btn-ghost !px-2 !py-2 disabled:opacity-30"
                  >
                    Prev
                  </button>
                  <span className="tabular-nums">Page {currentPage} of {numPages}</span>
                  <button
                    onClick={() => goToPage(Math.min(numPages, currentPage + 1))}
                    disabled={currentPage >= numPages}
                    className="btn-ghost !px-2 !py-2 disabled:opacity-30"
                  >
                    Next
                  </button>
                </div>
              )}
              {issuePins.length > 0 && (
                <span className="text-xs text-ink-500 ml-auto">
                  {pinsForCurrentPage.length} pin{pinsForCurrentPage.length === 1 ? '' : 's'}
                  {numPages > 1 ? ` on this page (${issuePins.length} total)` : ''}
                </span>
              )}
            </div>
          )}

          {drawingQuery.data && (
            <DrawingViewer
              fileUrl={drawingQuery.data.downloadUrl ?? ''}
              isPdf={Boolean(drawingQuery.data.downloadUrl?.toLowerCase().includes('.pdf'))}
              page={currentPage}
              onNumPages={setNumPages}
              pins={pinsForCurrentPage}
              placingMode={placingMode || Boolean(movingPin)}
              onPlacePin={handlePlaceClick}
              onPinClick={handlePinClick}
            />
          )}

          {!activeDrawingId && !drawingsQuery.isLoading && (
            <div className="tick-frame panel p-12 text-center text-sm text-ink-500">
              Upload a floor plan PDF, then click "Add pin" and tap the drawing to mark a spot.
            </div>
          )}
        </div>
      </div>

      <DrawingUploadModal open={uploadOpen} onClose={() => setUploadOpen(false)} projectId={projectId} hierarchy={hierarchyQuery.data ?? []} />
      <PinPanel
        projectId={projectId}
        pin={openPin}
        members={membersQuery.data ?? []}
        onClose={() => setOpenPin(null)}
        onMove={(pin) => { setOpenPin(null); setPlacingMode(false); setMovingPin(pin); }}
        onDeleted={() => setOpenPin(null)}
      />
    </>
  );
}
