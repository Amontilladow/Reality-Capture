import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Capture } from '@engineeringos/types';
import { ThreeJsViewer } from '../viewer/ThreeJsViewer';
import { CameraDetails } from './CameraDetails';
import { useRealityCapture } from '../../lib/hooks/use-reality-capture';

/** Inside a camera pin: the panorama itself, the way to its history, and the camera's exact position. */
export function PinReality({ projectId, locationId, captures }: { projectId: string; locationId: string; captures: Capture[] }) {
  const { enabled } = useRealityCapture();
  if (!enabled) return null;
  return <Content key={locationId} projectId={projectId} locationId={locationId} captures={captures} />;
}

function Content({ projectId, locationId, captures }: { projectId: string; locationId: string; captures: Capture[] }) {
  const photos = captures.filter((c) => c.captureType === 'photo_360' && (c.previewUrl ?? c.thumbnailUrl));
  const [id, setId] = useState('');
  const [details, setDetails] = useState(false);
  const photo = photos.find((p) => p.id === id) ?? photos[0];
  return (
    <div className="space-y-2">
      {photo && (
        <div className="h-64 sm:h-80 rounded overflow-hidden">
          <ThreeJsViewer key={photo.id} imageUrl={(photo.previewUrl ?? photo.thumbnailUrl)!} hotspots={[]} />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {photos.length > 1 && photos.map((p) => (
          <button key={p.id} type="button" aria-pressed={p.id === photo?.id} className={`${p.id === photo?.id ? 'btn-secondary' : 'btn-ghost'} !py-2 !px-4`} onClick={() => setId(p.id)}>
            {new Date(p.capturedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
          </button>
        ))}
        {captures.length > 1 && <Link className="text-blueprint underline ml-auto" to={`/projects/${projectId}/buildlens/${locationId}`}>Compare dates</Link>}
        <button type="button" className="btn-ghost !py-2" aria-expanded={details} onClick={() => setDetails(!details)}>Height, direction and survey</button>
      </div>
      {details && <CameraDetails projectId={projectId} locationId={locationId} />}
    </div>
  );
}
