import { AnimatedButton } from '../ui/AnimatedIcon';
import aTrash from 'react-useanimations/lib/trash2';
import { confirmDialog } from '../../store/confirm.store';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DrawingViewer } from '../drawing/DrawingViewer';
import { DrawingUploadModal } from '../drawing/DrawingUploadModal';
import { PinPanel } from '../drawing/PinPanel';
import {
  listDrawings, getDrawing, createPin, getPins, deleteDrawing, bulkDeleteDrawings, setCameraMap, type Drawing, type Pin,
} from '../../lib/api/drawings.api';
import { getHierarchy, updateLocation } from '../../lib/api/projects.api';
import { Input, SelectField } from '../ui/Field';
import { apiErrorMessage, bulkDeleteNote } from '../../lib/api/client';
import { DrawingGroupList } from '../drawing/DrawingGroupList';
import { useDrawingBrowser } from '../../lib/drawing-groups';
import { projectKeys, drawingKeys, pinKeys } from '../../lib/query-keys';
import { useProjectAccess } from '../../lib/hooks/use-project-access';

// Camera map: floor plans chosen for Reality Capture, with camera-location pins. The plans are the same
// files as under Issues > Floor plans and Drawings (nothing is copied); a plan appears here only when it was
// uploaded here, already had camera pins, or was added with "Add existing floor plan". So a PDF uploaded for
// an issue never turns up in Reality Capture on its own.
export function CameraMap({ projectId, uploadOpen, onCloseUpload }: { projectId: string; uploadOpen: boolean; onCloseUpload: () => void }) {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(searchParams.get('drawingId'));
  const [placingMode, setPlacingMode] = useState(false);
  const [movingPin, setMovingPin] = useState<Pin | null>(null);
  const [openPin, setOpenPin] = useState<Pin | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [numPages, setNumPages] = useState(1);

  const [buildingFilter, setBuildingFilter] = useState('');
  const [levelFilter, setLevelFilter] = useState('');
  const [titleSearch, setTitleSearch] = useState('');

  const drawingsQuery = useQuery({
    queryKey: drawingKeys.list(projectId),
    queryFn: () => listDrawings(projectId),
    enabled: Boolean(projectId),
  });

  const mapDrawings = useMemo(() => drawingsQuery.data?.filter((d) => d.cameraMap), [drawingsQuery.data]);
  const otherDrawings = (drawingsQuery.data ?? []).filter((d) => !d.cameraMap);

  const can = useProjectAccess(projectId);
  const addToMapMutation = useMutation({
    mutationFn: (drawingId: string) => setCameraMap(projectId, drawingId, true),
    onSuccess: (_d, drawingId) => {
      queryClient.invalidateQueries({ queryKey: drawingKeys.list(projectId) });
      selectDrawing(drawingId);
    },
  });

  const hierarchyQuery = useQuery({
    queryKey: projectKeys.hierarchy(projectId),
    queryFn: () => getHierarchy(projectId),
    enabled: Boolean(projectId),
  });

  const hierarchy = useMemo(() => hierarchyQuery.data ?? [], [hierarchyQuery.data]);

  const { filteredDrawings, groupedDrawings, levelOptions: levelOptionsForFilter } = useDrawingBrowser(
    mapDrawings,
    hierarchy,
    { buildingId: buildingFilter, levelId: levelFilter, search: titleSearch },
  );

  function selectDrawing(id: string) {
    setSelectedDrawingId(id);
    setPlacingMode(false);
    setMovingPin(null);
    setCurrentPage(1);
    setNumPages(1);
  }

  const activeDrawingId = selectedDrawingId ?? mapDrawings?.[0]?.id ?? null;

  const deleteDrawingMutation = useMutation({
    mutationFn: (drawingId: string) => deleteDrawing(projectId, drawingId),
    onSuccess: (_data, drawingId) => {
      queryClient.invalidateQueries({ queryKey: drawingKeys.list(projectId) });
      if (selectedDrawingId === drawingId) setSelectedDrawingId(null);
    },
  });

  async function handleDeleteDrawing(drawing: Drawing) {
    if (await confirmDialog(`Delete "${drawing.title}" and every camera pin on it that holds nothing? Pins with photos or issues are kept. This cannot be undone.`)) {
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

  const [bulkNote, setBulkNote] = useState<string | null>(null);
  const bulkDeleteDrawingsMutation = useMutation({
    mutationFn: () => bulkDeleteDrawings(projectId, [...selectedIds]),
    onMutate: () => setBulkNote(null),
    onSuccess: (result) => {
      setBulkNote(bulkDeleteNote(result, (id) => drawingsQuery.data?.find((d) => d.id === id)?.title));
      queryClient.invalidateQueries({ queryKey: drawingKeys.list(projectId) });
      if (selectedIds.has(activeDrawingId ?? '')) setSelectedDrawingId(null);
      setSelectedIds(new Set());
      setSelecting(false);
    },
  });

  const drawingQuery = useQuery({
    queryKey: drawingKeys.detail(projectId, activeDrawingId),
    queryFn: () => getDrawing(projectId, activeDrawingId!),
    enabled: Boolean(projectId && activeDrawingId),
  });

  const pinsQuery = useQuery({
    queryKey: pinKeys.forDrawing(projectId, activeDrawingId),
    queryFn: () => getPins(projectId, activeDrawingId!),
    enabled: Boolean(projectId && activeDrawingId),
  });

  // Only this plan's camera-location pins: an Issues/Snags pin placed via
  // Floor Plans on this same drawing never shows up here.
  const cameraPins = (pinsQuery.data ?? []).filter((p) => p.purpose === 'camera_location');
  const pinsForCurrentPage = cameraPins.filter((p) => p.pageNumber === currentPage);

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
      // Stay on the map once the deep-link parameters are used up.
      next.set('view', 'map');
      return next;
    }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinsQuery.data]);

  const createPinMutation = useMutation({
    mutationFn: (payload: { xNorm: number; yNorm: number }) =>
      createPin(projectId, activeDrawingId!, {
        posXNorm: payload.xNorm, posYNorm: payload.yNorm, pageNumber: currentPage,
        purpose: 'camera_location',
      }),
    onSuccess: (pin) => {
      queryClient.invalidateQueries({ queryKey: pinKeys.forDrawing(projectId, activeDrawingId) });
      setPlacingMode(false);
      setOpenPin(pin);
    },
  });

  const moveMutation = useMutation({
    mutationFn: (payload: { xNorm: number; yNorm: number }) =>
      updateLocation(projectId, movingPin!.locationId, { posXNorm: payload.xNorm, posYNorm: payload.yNorm }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: pinKeys.forDrawing(projectId, activeDrawingId) });
      setMovingPin(null);
    },
  });

  function handlePinClick(pin: Pin) {
    if (movingPin) return;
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

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 px-4 sm:px-6 pt-4">
        {can.floorPlansDelete && (mapDrawings ?? []).length > 0 && (
          <button onClick={() => { setSelecting(!selecting); setSelectedIds(new Set()); }} className="btn-secondary !py-2">
            {selecting ? 'Cancel' : 'Select'}
          </button>
        )}
        {otherDrawings.length > 0 && (
          <SelectField label="Add existing floor plan" value="" disabled={addToMapMutation.isPending}
            onChange={(e) => { if (e.target.value) addToMapMutation.mutate(e.target.value); }}>
            <option value="">Choose a plan…</option>
            {otherDrawings.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
          </SelectField>
        )}
        {otherDrawings.length > 0 && (
          <p className="text-xs text-ink-500">
            {otherDrawings.length === 1 ? '1 project floor plan is' : `${otherDrawings.length} project floor plans are`} not on the camera map yet.
          </p>
        )}
        {addToMapMutation.isError && <p className="field-error">{apiErrorMessage(addToMapMutation.error)}</p>}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 p-4 sm:p-6">
        <div className="lg:col-span-1 space-y-4">
          {drawingsQuery.isLoading && <div className="text-sm text-ink-500">Loading…</div>}
          {drawingsQuery.isError && (
            <div role="alert" className="panel p-4 space-y-2">
              <p className="field-error">Floor plans could not be loaded. {apiErrorMessage(drawingsQuery.error)}</p>
              <button className="btn-secondary !py-2" onClick={() => drawingsQuery.refetch()}>Try again</button>
            </div>
          )}
          {deleteDrawingMutation.isError && <p className="field-error">{apiErrorMessage(deleteDrawingMutation.error)}</p>}
          {bulkDeleteDrawingsMutation.isError && <p className="field-error">{apiErrorMessage(bulkDeleteDrawingsMutation.error)}</p>}
          {bulkNote && <p className="field-error">{bulkNote}</p>}
          {drawingsQuery.isSuccess && (mapDrawings ?? []).length === 0 && (
            <div className="tick-frame panel p-6 text-center text-sm text-ink-500">
              No floor plans on the camera map yet.
            </div>
          )}

          {selecting && selectedIds.size > 0 && (
            <div className="flex items-center gap-2 tick-frame panel px-4 py-2">
              <span className="text-sm font-medium">{selectedIds.size} selected</span>
              <AnimatedButton animation={aTrash} interaction="hover"
                onClick={async () => { if (await confirmDialog(`Delete ${selectedIds.size} floor plan(s)? Camera pins move to the plan\u2019s floor; on a plan with no floor they are removed, and their photos and issues are kept. This cannot be undone.`)) bulkDeleteDrawingsMutation.mutate(); }}
                disabled={bulkDeleteDrawingsMutation.isPending}
                className="btn-danger !px-4 !py-2 text-sm ml-auto"
              >
                {bulkDeleteDrawingsMutation.isPending ? 'Deleting…' : 'Delete selected'}
              </AnimatedButton>
            </div>
          )}

          {(mapDrawings ?? []).length > 0 && (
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
            </div>
          )}

          {drawingsQuery.isSuccess && (mapDrawings ?? []).length > 0 && filteredDrawings.length === 0 && (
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
                  Assign camera location
                </button>
              ) : (
                <div className="flex items-center gap-2 text-xs text-blueprint">
                  <span>Click on the drawing to drop a camera-location pin</span>
                  <button onClick={() => setPlacingMode(false)} className="text-ink-500 hover:text-ink-100">
                    Cancel
                  </button>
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
              {cameraPins.length > 0 && (
                <span className="text-xs text-ink-500 ml-auto">
                  {pinsForCurrentPage.length} pin{pinsForCurrentPage.length === 1 ? '' : 's'}
                  {numPages > 1 ? ` on this page (${cameraPins.length} total)` : ''}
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
              Upload a floor plan PDF, or add one the project already has. Then open it and click "Assign camera location" to drop a camera point. Once a pin is placed, open it to attach photos, video, or 360s.
            </div>
          )}
        </div>
      </div>

      <DrawingUploadModal cameraMap open={uploadOpen} onClose={onCloseUpload} projectId={projectId} hierarchy={hierarchyQuery.data ?? []} />
      <PinPanel
        projectId={projectId}
        pin={openPin}
        members={[]}
        onClose={() => setOpenPin(null)}
        onMove={(pin) => { setOpenPin(null); setPlacingMode(false); setMovingPin(pin); }}
        onDeleted={() => setOpenPin(null)}
      />
    </>
  );
}
