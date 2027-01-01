import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { fitSurveyToModel, type SurveyPoint } from '@engineeringos/types';
import { deleteSurveyControl, saveSurveyControl, type RealityAlignment } from '../../lib/api/reality.api';
import { apiErrorMessage } from '../../lib/api/client';
import { confirmDialog } from '../../store/confirm.store';
import { realityKeys } from '../../lib/query-keys';
import type { Vec3 } from '../../lib/reality';

export interface SurveyRow { easting: string; northing: string; elevation: string; model?: Vec3 }
export const emptySurveyRows = (): SurveyRow[] => [{ easting: '', northing: '', elevation: '' }, { easting: '', northing: '', elevation: '' }];

const complete = (r: SurveyRow) => Boolean(r.model) && r.easting.trim() !== '' && r.northing.trim() !== ''
  && [r.easting, r.northing, r.elevation].every((v) => v.trim() === '' || Number.isFinite(Number(v)));

// A row with anything in it must be finished, or it would be left out of the save without a word.
const unfinished = (r: SurveyRow) => !complete(r) && Boolean(r.model || r.easting.trim() || r.northing.trim() || r.elevation.trim());

/**
 * Ties survey coordinates to the model: for two or more control points, type the surveyed coordinates and
 * click the same point in the model. The model panel fills `model` for the active row.
 */
export function SurveyControlPanel({ projectId, modelId, existing, rows, active, onActive, onRows, onClose }: {
  projectId: string;
  modelId: string;
  existing: RealityAlignment['survey'];
  rows: SurveyRow[];
  active: number;
  onActive: (row: number) => void;
  onRows: (rows: SurveyRow[]) => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [error, setError] = useState('');
  const points = useMemo<SurveyPoint[]>(() => rows.filter(complete).map((r) => ({
    easting: Number(r.easting), northing: Number(r.northing),
    elevation: r.elevation.trim() === '' ? null : Number(r.elevation),
    model: { x: r.model!.x, y: r.model!.y, z: r.model!.z },
  })), [rows]);
  const preview = useMemo(() => {
    if (points.length < 2) return null;
    try { return { fit: fitSurveyToModel(points), problem: '' }; } catch (e) { return { fit: null, problem: (e as Error).message }; }
  }, [points]);
  const partial = rows.map((r, i) => (unfinished(r) ? i + 1 : 0)).filter(Boolean);
  const done = async () => { await queryClient.invalidateQueries({ queryKey: realityKeys.alignments(projectId) }); onClose(); };
  const save = useMutation({ mutationFn: () => saveSurveyControl(projectId, modelId, points), onSuccess: done, onError: (e) => setError(apiErrorMessage(e)) });
  const remove = useMutation({ mutationFn: () => deleteSurveyControl(projectId, modelId), onSuccess: done, onError: (e) => setError(apiErrorMessage(e)) });
  const set = (i: number, patch: Partial<SurveyRow>) => onRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <div className="h-full overflow-y-auto p-4 space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold">Survey control</h2>
          <p className="text-xs text-ink-500">For each control point, enter its surveyed coordinates in metres, then press Pick and click the same point in the model. Use points far apart.</p>
        </div>
        <button type="button" className="btn-ghost !py-2" onClick={onClose}>Close</button>
      </div>
      {existing && (
        <p className="text-xs text-ink-300">
          This model already has survey control (RMS {existing.rmsErrorM.toFixed(3)} m). Saving replaces it.{' '}
          <button type="button" className="text-danger underline" onClick={async () => { if (await confirmDialog('Remove the survey control of this model? Positions fall back to the pins and model points.')) remove.mutate(); }}>Remove</button>
        </p>
      )}
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-center">
          {(['easting', 'northing', 'elevation'] as const).map((k) => (
            <input key={k} className="field-input !py-2" inputMode="decimal" aria-label={`Point ${i + 1} ${k}`} placeholder={k === 'elevation' ? 'Elevation (optional)' : k[0].toUpperCase() + k.slice(1)}
              value={r[k]} onFocus={() => onActive(i)} onChange={(e) => set(i, { [k]: e.target.value })} />
          ))}
          <button type="button" aria-pressed={active === i} className={`${active === i ? 'btn-secondary' : 'btn-ghost'} !py-2 text-xs`} onClick={() => onActive(i)}>
            {r.model ? `${r.model.x.toFixed(2)}, ${r.model.z.toFixed(2)} m` : active === i ? 'Click the model' : 'Pick'}
          </button>
        </div>
      ))}
      {rows.length < 12 && <button type="button" className="btn-ghost !py-2" onClick={() => { onRows([...rows, { easting: '', northing: '', elevation: '' }]); onActive(rows.length); }}>Add point</button>}
      {preview?.problem && <p role="alert" className="field-error">{preview.problem}</p>}
      {preview?.fit && <p className="text-xs text-ink-300">RMS {preview.fit.rmsErrorM.toFixed(3)} m over {points.length} points.{points.length === 2 ? ' Two points cannot show an error in either one: add a third to check.' : ''}</p>}
      {partial.length > 0 && <p className="text-xs text-warn">To save, finish or clear point {partial.join(', ')}: easting, northing and a picked model point are needed.</p>}
      {error && <p className="field-error">{error}</p>}
      <button type="button" className="btn-primary" disabled={!preview?.fit || partial.length > 0 || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save survey control'}</button>
    </div>
  );
}
