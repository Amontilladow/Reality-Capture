import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fitPlanToModel, type RegistrationPoint } from '@engineeringos/types';
import { DrawingViewer } from '../drawing/DrawingViewer';
import { getDrawing, listDrawings, type Pin } from '../../lib/api/drawings.api';
import { deleteRegistration, saveRegistration, type PlanRegistration } from '../../lib/api/reality.api';
import { apiErrorMessage } from '../../lib/api/client';
import { confirmDialog } from '../../store/confirm.store';
import { Input, SelectField } from '../ui/Field';
import type { Vec3 } from '../../lib/reality';
import { floorForBases, median, type FloorLevel } from '../../lib/floorDatum';
import { assessRegistration, residuals, unresolved } from '../../lib/registrationAids';
import { drawingKeys, realityKeys } from '../../lib/query-keys';

export interface DraftPoint { planX: number; planY: number; model?: Vec3 & { baseY?: number; snapped?: boolean | 'crowded' } }

/**
 * Registers one floor-plan page to the model: click a point on the plan, then the same point on the model
 * floor, at least twice. The points live in the page so the model panel can feed them.
 */
export function RegistrationPanel({ projectId, modelId, registrations, points, floors, footprintM, onPointsChange, snap, onSnapChange, onClose }: {
  projectId: string;
  modelId: string;
  registrations: PlanRegistration[];
  points: DraftPoint[];
  floors: FloorLevel[];
  /** Diagonal of the building's footprint, to judge how well the points are spread. */
  footprintM?: number | null;
  onPointsChange: (points: DraftPoint[]) => void;
  snap: boolean;
  onSnapChange: (snap: boolean) => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [drawingId, setDrawingId] = useState('');
  const [page, setPage] = useState(1);
  const [numPages, setNumPages] = useState(1);
  const [aspect, setAspect] = useState<number | null>(null);
  const [height, setHeight] = useState('1.6');
  const [floorId, setFloorId] = useState('');
  const [zoom, setZoom] = useState(1);

  const drawings = useQuery({ queryKey: drawingKeys.list(projectId), queryFn: () => listDrawings(projectId) });
  const drawing = useQuery({ queryKey: drawingKeys.detail(projectId, drawingId), queryFn: () => getDrawing(projectId, drawingId), enabled: Boolean(drawingId) });
  const existing = registrations.find((r) => r.drawingId === drawingId && r.pageNumber === page);

  const complete = points.filter((p): p is RegistrationPoint => !unresolved(p));
  const preview = useMemo(() => {
    if (complete.length < 2 || !aspect) return null;
    try { return { fit: fitPlanToModel(complete, aspect), error: null }; } catch (e) { return { fit: null, error: (e as Error).message }; }
  }, [complete, aspect]);
  // Horizontal fit uses the clicked points; the floor height comes from the model, not from the click.
  const bases = points.flatMap((p) => (p.model?.baseY !== undefined ? [p.model.baseY] : []));
  const floor = floors.find((f) => f.id === floorId) ?? floorForBases(floors, bases);
  const floorY = floor?.y ?? (bases.length ? median(bases) : undefined);
  const quality = preview?.fit ? assessRegistration(preview.fit, complete, footprintM ?? undefined) : null;
  const pending = points.findIndex(unresolved);
  const awaitingModel = pending >= 0;
  const crowded = points[pending]?.model?.snapped === 'crowded';
  const savedMax = existing ? Math.max(...residuals(existing, existing.points)) : 0;

  const done = () => { queryClient.invalidateQueries({ queryKey: realityKeys.alignments(projectId) }); onPointsChange([]); };
  const save = useMutation({
    mutationFn: () => saveRegistration(projectId, { modelId, drawingId, pageNumber: page, pageAspect: aspect!, cameraHeightM: Number(height), floorY,
      points: complete.map(({ planX, planY, model }) => ({ planX, planY, model: { x: model.x, y: model.y, z: model.z } })),
    }),
    onSuccess: () => { done(); onClose(); },
  });
  // A pending "Save anyway?" belongs to exactly these inputs; any change, or closing the panel, cancels it.
  const asking = useRef<AbortController | null>(null);
  useEffect(() => () => { asking.current?.abort(); asking.current = null; }, [points, drawingId, page, modelId, height, floorId, floorY, footprintM]);
  const heightOk = height.trim() !== '' && Number(height) >= 0 && Number(height) <= 10;
  async function requestSave() {
    if (!quality?.warnings.length) { save.mutate(); return; }
    if (asking.current) return;
    const question = new AbortController();
    asking.current = question;
    const ok = await confirmDialog({
      title: 'Save a registration that has not passed its checks?',
      message: quality.warnings.join(' '),
      confirmLabel: 'Save anyway',
      focusCancel: true,
      signal: question.signal,
    });
    if (asking.current === question) asking.current = null;
    if (ok && !question.signal.aborted) save.mutate();
  }
  const remove = useMutation({ mutationFn: () => deleteRegistration(projectId, existing!.id), onSuccess: done });

  const pins = points.map((p, i) => ({
    locationId: `point-${i}`, name: `${i + 1}`, posXNorm: p.planX, posYNorm: p.planY, pageNumber: page,
    createdVia: 'manual', createdAt: '', captureCount: 0, linkedRecord: null, purpose: 'camera_location',
  }) as Pin);

  return (
    <div className="h-full overflow-y-auto p-4 space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold">Register a floor plan to this model</h2>
          <p className="text-xs text-ink-500">Click a point on the plan, then the same point in the model (a wall corner works well; the height you click does not matter). Pick clear corners near opposite ends of the building and zoom the plan to place them exactly. If corners in the model are close together, pan it (right-drag) and zoom in (scroll) before picking. Two points are the minimum; use three or more to check the accuracy. Use a section cut to see inside the building.</p>
        </div>
        <button className="btn-ghost !py-2" onClick={() => { onPointsChange([]); onClose(); }}>Close</button>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <SelectField label="Floor plan" value={drawingId} onChange={(e) => { setDrawingId(e.target.value); setPage(1); setAspect(null); onPointsChange([]); }}>
          <option value="">Choose a plan…</option>
          {(drawings.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
        </SelectField>
        <Input label="Camera height above floor (m)" type="number" step="0.1" min="0" max="10" value={height} onChange={(e) => setHeight(e.target.value)} />
      </div>
      {floors.length > 0 && (
        <SelectField label="Floor level" value={floorId} onChange={(e) => setFloorId(e.target.value)}>
          <option value="">{floor && !floorId ? `Automatic: ${floor.name}` : 'Automatic (from the clicked elements)'}</option>
          {floors.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </SelectField>
      )}
      {drawings.isSuccess && drawings.data.length === 0 && <p className="text-xs text-warn">This project has no floor plans yet. Upload one under Captures, Camera map.</p>}
      {existing && (
        <p className="text-xs text-ink-300">
          This page is already registered (largest point error {savedMax.toFixed(2)} m, RMS {existing.rmsErrorM.toFixed(2)} m; not checked independently). New points replace it.{' '}
          <button className="text-danger underline" onClick={async () => { if (await confirmDialog('Remove this registration? Camera positions from this plan will no longer link to the model.')) remove.mutate(); }}>Remove</button>
        </p>
      )}
      <p role="status" className="text-xs text-blueprint">
        {!drawingId ? '' : crowded ? `Point ${pending + 1} is not resolved: it is not clear which corner you meant. Zoom the model and click the corner itself again, or switch snapping off to place it by hand.`
          : awaitingModel ? `Point ${pending + 1}: now click the same place on the model.` : `Click point ${points.length + 1} on the plan.`}
      </p>
      {drawing.data?.downloadUrl && (
        <>
          {numPages > 1 && (
            <div className="flex items-center gap-2 text-xs">
              <button className="btn-ghost !py-2" disabled={page <= 1} onClick={() => { setPage(page - 1); onPointsChange([]); }}>Prev</button>
              <span>Page {page} of {numPages}</span>
              <button className="btn-ghost !py-2" disabled={page >= numPages} onClick={() => { setPage(page + 1); onPointsChange([]); }}>Next</button>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-ink-500">Plan zoom</span>
            {[1, 2, 4].map((z) => (
              <button key={z} type="button" aria-pressed={zoom === z} className={`${zoom === z ? 'btn-secondary' : 'btn-ghost'} !px-4 !py-2`} onClick={() => setZoom(z)}>{z}×</button>
            ))}
            <label className="ml-auto inline-flex items-center gap-2">
              <input type="checkbox" checked={snap} onChange={(e) => onSnapChange(e.target.checked)} />
              Snap to model corners
            </label>
          </div>
          <DrawingViewer
            zoom={zoom}
            referencePoints
            fileUrl={drawing.data.downloadUrl}
            isPdf={drawing.data.downloadUrl.toLowerCase().includes('.pdf')}
            page={page}
            onNumPages={setNumPages}
            onPageSize={(w, h) => setAspect(h / w)}
            pins={pins}
            placingMode={!awaitingModel}
            onPlacePin={(x, y) => onPointsChange([...points, { planX: x, planY: y }])}
          />
        </>
      )}
      {points.length > 0 && (
        <ul className="text-xs space-y-2">
          {points.map((p, i) => {
            const at = unresolved(p) ? -1 : complete.indexOf(p as RegistrationPoint);
            const residual = quality && at >= 0 ? quality.residuals[at] : null;
            return (
              <li key={i} className="flex items-center gap-2">
                <span className="tabular-nums">{i + 1}.</span>
                <span className="text-ink-500">
                  {p.model ? `model ${p.model.x.toFixed(2)}, ${p.model.z.toFixed(2)} m` : 'waiting for the model point'}
                  {p.model?.snapped === true && ' · on a model corner'}
                  {p.model?.snapped === false && ' · free point, not on a corner'}
                  {p.model?.snapped === 'crowded' && <span className="text-warn"> · corner not certain</span>}
                  {residual !== null && ` · ${residual.toFixed(2)} m out`}
                </span>
                <button className="text-danger ml-auto" onClick={() => onPointsChange(points.filter((_, j) => j !== i))}>Remove</button>
              </li>
            );
          })}
        </ul>
      )}
      {!heightOk && <p className="field-error">Enter the camera height above the floor, from 0 to 10 m.</p>}
      {preview?.error && <p className="field-error">{preview.error}</p>}
      {quality && preview?.fit && (
        <div className="space-y-2 text-xs">
          <p className={quality.warnings.length ? 'text-warn' : 'text-ink-100'}>
            <span className="text-sm font-semibold">Largest point error {quality.maxM.toFixed(2)} m</span>
            {` · RMS ${preview.fit.rmsErrorM.toFixed(2)} m · ${complete.length} points`}
          </p>
          <p className="text-ink-500">This measures how well the points agree with each other, not where the building really is. A shift or scale error common to all points does not show here: check a place you did not use.</p>
        </div>
      )}
      {quality?.warnings.map((w) => <p key={w} role="alert" className="text-xs text-warn">{w}</p>)}
      {(save.isError || remove.isError) && <p className="field-error">{apiErrorMessage(save.error ?? remove.error)}</p>}
      <button className="btn-primary" disabled={!preview?.fit || !heightOk || points.some((p) => p.model?.snapped === 'crowded') || save.isPending} onClick={() => void requestSave()}>
        {save.isPending ? 'Saving…' : 'Save registration'}
      </button>
    </div>
  );
}
