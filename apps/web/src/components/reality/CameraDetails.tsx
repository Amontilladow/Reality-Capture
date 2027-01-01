import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Capture, CameraLocation } from '@engineeringos/types';
import { listCameraLocations, listCaptures } from '../../lib/api/captures.api';
import { savePlacement, savePlanHeading } from '../../lib/api/reality.api';
import { apiErrorMessage } from '../../lib/api/client';
import { captureKeys, captureLocationKeys } from '../../lib/query-keys';
import { Input, SelectField } from '../ui/Field';

const text = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v));
const number = (v: string) => (v.trim() === '' ? null : Number(v));

/** Camera height, survey coordinates and the viewing direction of each 360° photo at one camera point. */
export function CameraDetails({ projectId, locationId, canEdit = true }: { projectId: string; locationId: string; canEdit?: boolean }) {
  const locations = useQuery({ queryKey: captureLocationKeys.cameras(projectId), queryFn: () => listCameraLocations(projectId) });
  const captures = useQuery({
    queryKey: captureKeys.station(projectId, locationId),
    queryFn: () => listCaptures(projectId, { locationId, perPage: 100 }),
  });
  const location = (locations.data ?? []).find((l) => l.id === locationId);
  const photos = (captures.data?.data ?? []).filter((c) => c.captureType === 'photo_360');
  if (locations.isError || captures.isError) return <p className="field-error">{apiErrorMessage(locations.error ?? captures.error)}</p>;
  if (!location) return null;
  return (
    <div className="space-y-4">
      <Position key={location.id} projectId={projectId} location={location} canEdit={canEdit} />
      {photos.length > 0 && <Direction projectId={projectId} photos={photos} canEdit={canEdit} />}
    </div>
  );
}

function Position({ projectId, location, canEdit }: { projectId: string; location: CameraLocation; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const [height, setHeight] = useState(text(location.cameraHeightM));
  const [e, setE] = useState(text(location.surveyE));
  const [n, setN] = useState(text(location.surveyN));
  const [z, setZ] = useState(text(location.surveyZ));
  const heightOk = height.trim() === '' || (Number(height) >= 0 && Number(height) <= 10);
  const surveyOk = (e.trim() === '') === (n.trim() === '') && !(e.trim() === '' && z.trim() !== '')
    && [e, n, z].every((v) => v.trim() === '' || Number.isFinite(Number(v)));
  const save = useMutation({
    mutationFn: () => savePlacement(projectId, location.id, {
      cameraHeightM: number(height),
      survey: e.trim() === '' ? null : { easting: Number(e), northing: Number(n), elevation: number(z) },
    }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: captureLocationKeys.cameras(projectId) }),
  });
  return (
    <form className="space-y-2" onSubmit={(ev) => { ev.preventDefault(); save.mutate(); }} onChange={() => { if (save.isSuccess) save.reset(); }}>
      <div className="field-label">Camera position</div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <Input label="Height above floor (m)" requirement="optional" type="number" step="0.01" min="0" max="10" value={height} disabled={!canEdit} onChange={(ev) => setHeight(ev.target.value)} />
        <Input label="Easting (m)" requirement="optional" inputMode="decimal" value={e} disabled={!canEdit} onChange={(ev) => setE(ev.target.value)} />
        <Input label="Northing (m)" requirement="optional" inputMode="decimal" value={n} disabled={!canEdit} onChange={(ev) => setN(ev.target.value)} />
        <Input label="Floor elevation (m)" requirement="optional" inputMode="decimal" value={z} disabled={!canEdit} onChange={(ev) => setZ(ev.target.value)} />
      </div>
      <p className="text-xs text-ink-500">Survey coordinates are used once the model has survey control. Without them the pin or model point sets the position.</p>
      {!surveyOk && <p className="field-error">Enter both easting and northing as numbers, or leave all three empty.</p>}
      {save.isError && <p className="field-error">{apiErrorMessage(save.error)}</p>}
      {canEdit && (
        <button type="submit" className="btn-secondary !py-2" disabled={!heightOk || !surveyOk || save.isPending}>
          {save.isPending ? 'Saving…' : save.isSuccess ? 'Saved' : 'Save position'}
        </button>
      )}
    </form>
  );
}

function Direction({ projectId, photos, canEdit }: { projectId: string; photos: Capture[]; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const [id, setId] = useState(photos[0].id);
  const photo = photos.find((p) => p.id === id) ?? photos[0];
  const [heading, setHeading] = useState(photo.planHeadingDeg ?? 0);
  useEffect(() => { setHeading(photo.planHeadingDeg ?? 0); }, [photo.id, photo.planHeadingDeg]);
  const save = useMutation({
    mutationFn: (value: number | null) => savePlanHeading(projectId, photo.id, value),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: captureKeys.all(projectId) }),
  });
  const src = photo.previewUrl ?? photo.thumbnailUrl;
  const degrees = Math.round((heading + 360) % 360);
  return (
    <div className="space-y-2">
      <div className="field-label">Viewing direction</div>
      {photos.length > 1 && (
        <SelectField label="360° photo" value={photo.id} onChange={(e) => setId(e.target.value)}>
          {photos.map((p) => <option key={p.id} value={p.id}>{p.title || new Date(p.capturedAt).toLocaleDateString('en-GB')}</option>)}
        </SelectField>
      )}
      {src && (
        <div className="relative max-w-md">
          <img src={src} alt="360° photo laid flat" className="w-full rounded" />
          <span aria-hidden="true" className="absolute inset-y-0 left-1/2 w-px bg-signal" />
        </div>
      )}
      <p className="text-xs text-ink-500">Which way on the floor plan is the line in the middle of the photo? 0° is the top of the plan, 90° its right side.</p>
      <div className="flex items-center gap-4">
        <svg aria-hidden="true" viewBox="-12 -12 24 24" className="w-10 h-10 shrink-0 text-signal">
          <circle r="11" fill="none" stroke="currentColor" strokeWidth="1" opacity="0.4" />
          <path d="M0 -9L4 5L0 2L-4 5Z" fill="currentColor" transform={`rotate(${degrees})`} />
        </svg>
        <input type="range" aria-label="Viewing direction in degrees" min={0} max={359} value={degrees} disabled={!canEdit}
          onChange={(e) => setHeading(Number(e.target.value))} className="flex-1 accent-signal" />
        <span className="tabular-nums text-sm w-12 text-right">{degrees}°</span>
      </div>
      {save.isError && <p className="field-error">{apiErrorMessage(save.error)}</p>}
      {canEdit && (
        <div className="flex gap-2">
          <button type="button" className="btn-secondary !py-2" disabled={save.isPending} onClick={() => save.mutate(degrees)}>Save direction</button>
          {photo.planHeadingDeg != null && <button type="button" className="btn-ghost !py-2" disabled={save.isPending} onClick={() => save.mutate(null)}>Clear</button>}
        </div>
      )}
    </div>
  );
}
