import { useMemo, useState } from 'react';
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
import { registrationWarnings, residuals } from '../../lib/registrationAids';

export interface DraftPoint { planX: number; planY: number; model?: Vec3 & { baseY?: number; snapped?: boolean | 'crowded' } }

/**
 * Registers one floor-plan page to the model: click a point on the plan, then the same point on the model
 * floor, at least twice. The points live in the page so the model panel can feed them.
 */
export function RegistrationPanel({ projectId, modelId, registrations, points, floors, onPointsChange, snap, onSnapChange, onClose }: {
  projectId: string;
  modelId: string;
  registrations: PlanRegistration[];
  points: DraftPoint[];
  floors: FloorLevel[];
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

  const drawings = useQuery({ queryKey: ['drawings', projectId], queryFn: () => listDrawings(projectId) });
  const drawing = useQuery({ queryKey: ['drawing', projectId, drawingId], queryFn: () => getDrawing(projectId, drawingId), enabled: Boolean(drawingId) });
  const existing = registrations.find((r) => r.drawingId === drawingId && r.pageNumber === page);

  const complete = points.filter((p): p is RegistrationPoint => Boolean(p.model));
  const preview = useMemo(() => {
    if (complete.length < 2 || !aspect) return null;
    try { return { fit: fitPlanToModel(complete, aspect), error: null }; } catch (e) { return { fit: null, error: (e as Error).message }; }
  }, [complete, aspect]);
  // Horizontal fit uses the clicked points; the floor height comes from the model, not from the click.
  const bases = points.flatMap((p) => (p.model?.baseY !== undefined ? [p.model.baseY] : []));
  const floor = floors.find((f) => f.id === floorId) ?? floorForBases(floors, bases);
  const floorY = floor?.y ?? (bases.length ? median(bases) : undefined);
  const warnings = preview?.fit ? registrationWarnings(preview.fit, complete) : [];
  const off = preview?.fit ? residuals(preview.fit, complete) : [];
  const awaitingModel = points.length > 0 && !points[points.length - 1].model;

  const done = () => { queryClient.invalidateQueries({ queryKey: ['reality-alignment', projectId] }); onPointsChange([]); };
  const save = useMutation({
    mutationFn: () => saveRegistration(projectId, { modelId, drawingId, pageNumber: page, pageAspect: aspect!, cameraHeightM: Number(height), floorY,
      points: complete.map(({ planX, planY, model }) => ({ planX, planY, model: { x: model.x, y: model.y, z: model.z } })),
    }),
    onSuccess: () => { done(); onClose(); },
  });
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
          This page is already registered (fit error {existing.rmsErrorM.toFixed(2)} m). New points replace it.{' '}
          <button className="text-danger underline" onClick={async () => { if (await confirmDialog('Remove this registration? Camera positions from this plan will no longer link to the model.')) remove.mutate(); }}>Remove</button>
        </p>
      )}
      <p role="status" className="text-xs text-blueprint">
        {!drawingId ? '' : awaitingModel ? `Point ${points.length}: now click the same place on the model.` : `Click point ${points.length + 1} on the plan.`}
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
          {points.map((p, i) => (
            <li key={i} className="flex items-center gap-2">
              <span className="tabular-nums">{i + 1}.</span>
              <span className="text-ink-500">
                {p.model ? `model ${p.model.x.toFixed(2)}, ${p.model.z.toFixed(2)} m` : 'waiting for the model point'}
                {p.model?.snapped === true && ' · on a model corner'}
                {p.model?.snapped === false && ' · free point, not on a corner'}
                {p.model?.snapped === 'crowded' && ' · corners too close to tell apart: zoom the model and pick again'}
                {off[i] !== undefined && complete.length > 2 && ` · ${off[i].toFixed(2)} m out`}
              </span>
              <button className="text-danger ml-auto" onClick={() => onPointsChange(points.filter((_, j) => j !== i))}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      {preview?.error && <p className="field-error">{preview.error}</p>}
      {preview?.fit && (
        <p className="text-xs text-ink-300">
          {complete.length === 2
            ? 'Two points fit exactly, so the accuracy cannot be checked. Add a third point to verify.'
            : `Fit error ${preview.fit.rmsErrorM.toFixed(2)} m across ${complete.length} points.`}
        </p>
      )}
      {warnings.map((w) => <p key={w} role="alert" className="text-xs text-warn">{w}</p>)}
      {(save.isError || remove.isError) && <p className="field-error">{apiErrorMessage(save.error ?? remove.error)}</p>}
      <button className="btn-primary" disabled={!preview?.fit || save.isPending}
        onClick={async () => {
          if (warnings.length && !(await confirmDialog(`${warnings.join(' ')} Save this registration anyway?`))) return;
          save.mutate();
        }}>
        {save.isPending ? 'Saving…' : 'Save registration'}
      </button>
    </div>
  );
}
