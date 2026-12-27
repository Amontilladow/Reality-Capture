import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Location } from '@engineeringos/types';
import { listCameraLocations, listCaptures } from '../../lib/api/captures.api';
import { getHierarchy } from '../../lib/api/projects.api';
import { apiErrorMessage } from '../../lib/api/client';
import { projectKeys, captureKeys, captureLocationKeys } from '../../lib/query-keys';
import { cameraLocationLabel } from '../../lib/camera-locations';
import { Input, SelectField } from '../ui/Field';
import { CaptureGrid } from './CaptureGrid';
import { CaptureUploadModal } from './CaptureUploadModal';

const PAGE_SIZE = 60;

export function CaptureLibrary({ projectId, uploadOpen, onCloseUpload }: { projectId: string; uploadOpen: boolean; onCloseUpload: () => void }) {
  const [buildingId, setBuildingId] = useState('');
  const [levelId, setLevelId] = useState('');
  const [captureType, setCaptureType] = useState('');
  const [date, setDate] = useState('');
  const [onlyUnassigned, setOnlyUnassigned] = useState(false);
  const [showEvidence, setShowEvidence] = useState(false);
  const [page, setPage] = useState(1);

  const hierarchy = useQuery({ queryKey: projectKeys.hierarchy(projectId), queryFn: () => getHierarchy(projectId) });
  const locations = useQuery({ queryKey: captureLocationKeys.cameras(projectId), queryFn: () => listCameraLocations(projectId) });

  const query = {
    perPage: PAGE_SIZE, page,
    ...(showEvidence ? {} : { origin: 'site' as const }),
    ...(buildingId ? { buildingId } : {}),
    ...(levelId ? { levelId } : {}),
    ...(captureType ? { captureType } : {}),
    ...(date ? { dateFrom: new Date(`${date}T00:00:00`).toISOString(), dateTo: new Date(`${date}T23:59:59.999`).toISOString() } : {}),
    ...(onlyUnassigned ? { unassigned: 'true' as const } : {}),
  };
  const captures = useQuery({
    queryKey: captureKeys.library(projectId, query),
    queryFn: () => listCaptures(projectId, query),
    // Uploads are processed in the background; refresh until they are ready.
    refetchInterval: (q) => (q.state.data?.data.some((c) => c.status === 'processing') ? 3000 : false),
  });
  const unassigned = useQuery({
    queryKey: captureKeys.unassignedCount(projectId),
    queryFn: () => listCaptures(projectId, { origin: 'site', unassigned: 'true', perPage: 1 }),
  });

  const levels = (hierarchy.data ?? []).find((b) => b.id === buildingId)?.levels ?? [];
  const filtered = Boolean(buildingId || levelId || captureType || date || onlyUnassigned);
  const total = captures.data?.meta?.total ?? 0;
  const unassignedCount = unassigned.data?.meta?.total ?? 0;
  const reset = () => setPage(1);

  return (
    <div className="p-4 sm:p-6 space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <SelectField label="Building" value={buildingId} onChange={(e) => { setBuildingId(e.target.value); setLevelId(''); reset(); }}>
          <option value="">All buildings</option>
          {(hierarchy.data ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </SelectField>
        <SelectField label="Floor" value={levelId} disabled={!buildingId} onChange={(e) => { setLevelId(e.target.value); reset(); }}>
          <option value="">{buildingId ? 'All floors' : 'Pick a building first'}</option>
          {levels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </SelectField>
        <SelectField label="Type" value={captureType} onChange={(e) => { setCaptureType(e.target.value); reset(); }}>
          <option value="">All types</option>
          <option value="photo_360">360° photos</option>
          <option value="photo_standard">Standard photos</option>
          <option value="video">Videos</option>
        </SelectField>
        <Input label="Date" type="date" value={date} onChange={(e) => { setDate(e.target.value); reset(); }} />
      </div>

      <div className="flex flex-wrap items-center gap-4 text-xs text-ink-300">
        <label className="inline-flex items-center gap-2">
          <input type="checkbox" checked={onlyUnassigned} onChange={(e) => { setOnlyUnassigned(e.target.checked); reset(); }} />
          Unassigned only{unassignedCount > 0 ? ` (${unassignedCount})` : ''}
        </label>
        <label className="inline-flex items-center gap-2">
          <input type="checkbox" checked={showEvidence} onChange={(e) => { setShowEvidence(e.target.checked); reset(); }} />
          Include issue and QA/QC evidence photos
        </label>
      </div>
      {onlyUnassigned && <p className="text-xs text-ink-500">These have no camera location, so they are missing from building, floor and Timeline views. Open one to assign it.</p>}

      {captures.isLoading && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4" aria-label="Loading captures">
          {Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-32 panel animate-pulse bg-base-700/40" />)}
        </div>
      )}
      {captures.isError && (
        <div role="alert" className="panel p-8 text-center space-y-4">
          <p className="text-sm text-danger">Captures could not be loaded. {apiErrorMessage(captures.error)}</p>
          <button className="btn-secondary !py-2" onClick={() => captures.refetch()}>Try again</button>
        </div>
      )}
      {captures.data && <CaptureGrid projectId={projectId} captures={captures.data.data} hasActiveFilters={filtered} />}

      {total > PAGE_SIZE && (
        <div className="flex items-center justify-center gap-4 text-xs text-ink-300">
          <button className="btn-ghost !py-2" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span className="tabular-nums">Page {page} of {Math.ceil(total / PAGE_SIZE)}</span>
          <button className="btn-ghost !py-2" disabled={page * PAGE_SIZE >= total} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}

      <CaptureUploadModal open={uploadOpen} onClose={onCloseUpload} projectId={projectId}
        locations={(locations.data ?? []).map((l) => ({ id: l.id, name: cameraLocationLabel(l) }) as Location)} />
    </div>
  );
}
