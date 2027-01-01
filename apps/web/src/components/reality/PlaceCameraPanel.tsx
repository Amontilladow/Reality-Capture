import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CameraLocation } from '@engineeringos/types';
import { createCameraPoint, savePlacement } from '../../lib/api/reality.api';
import { getHierarchy } from '../../lib/api/projects.api';
import { apiErrorMessage } from '../../lib/api/client';
import { captureLocationKeys, projectKeys } from '../../lib/query-keys';
import { cameraLocationLabel } from '../../lib/camera-locations';
import { Input, SelectField } from '../ui/Field';
import type { Vec3 } from '../../lib/reality';

/** Saves the floor point clicked in the model as a camera position: an existing point, or a new one. */
export function PlaceCameraPanel({ projectId, modelId, point, location, defaultLevelId, onDone }: {
  projectId: string;
  modelId: string;
  /** The clicked floor point, or null while waiting for the click. */
  point: Vec3 | null;
  location?: CameraLocation;
  defaultLevelId?: string | null;
  onDone: (locationId?: string) => void;
}) {
  const queryClient = useQueryClient();
  const hierarchy = useQuery({ queryKey: projectKeys.hierarchy(projectId), queryFn: () => getHierarchy(projectId) });
  const levels = (hierarchy.data ?? []).flatMap((b) => (b.levels ?? []).map((l) => ({ id: l.id, label: `${b.name} · ${l.name}` })));
  const [levelId, setLevelId] = useState('');
  const [name, setName] = useState('');
  const wanted = levelId || location?.levelId || defaultLevelId || '';
  // Only a floor the list shows can be saved to.
  const chosenLevel = levels.some((l) => l.id === wanted) ? wanted : '';
  const done = async (locationId: string) => {
    await queryClient.invalidateQueries({ queryKey: captureLocationKeys.cameras(projectId) });
    onDone(locationId);
  };
  const move = useMutation({
    mutationFn: () => savePlacement(projectId, location!.id, { modelPoint: { modelId, ...point! } }),
    onSuccess: () => done(location!.id),
  });
  const create = useMutation({
    mutationFn: () => createCameraPoint(projectId, { levelId: chosenLevel, name: name.trim(), modelPoint: { modelId, ...point! } }),
    onSuccess: (r) => done(r.locationId),
  });
  return (
    <div className="panel p-4 space-y-4" data-testid="place-camera">
      <div className="flex items-start justify-between gap-4">
        <p role="status" className="text-xs text-blueprint">
          {point ? `Floor point ${point.x.toFixed(2)}, ${point.z.toFixed(2)} m at level ${point.y.toFixed(2)} m. Click again to change it.` : 'Click the floor of the model where the camera stood. Use the Section slider to see inside.'}
        </p>
        <button type="button" className="btn-ghost !py-2" onClick={() => onDone()}>Cancel</button>
      </div>
      {point && location && (
        <button type="button" className="btn-primary !py-2" disabled={move.isPending} onClick={() => { create.reset(); move.mutate(); }}>
          Set as position of {cameraLocationLabel(location)}
        </button>
      )}
      {point && (
        <form className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end" onSubmit={(e) => { e.preventDefault(); move.reset(); create.mutate(); }}>
          <SelectField label="Building and floor" value={chosenLevel} onChange={(e) => setLevelId(e.target.value)}>
            <option value="">Choose a floor…</option>
            {levels.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
          </SelectField>
          <Input label="New camera point name" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="btn-secondary !py-2" disabled={!chosenLevel || !name.trim() || create.isPending}>Create camera point here</button>
        </form>
      )}
      {(move.isError || create.isError) && <p className="field-error">{apiErrorMessage(move.error ?? create.error)}</p>}
    </div>
  );
}
