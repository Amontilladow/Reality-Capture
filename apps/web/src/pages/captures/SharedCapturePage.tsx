import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { CaptureType, ProjectPhase } from '@engineeringos/types';
import { PROJECT_PHASES, PROJECT_PHASE_LABELS } from '@engineeringos/types';
import { PageHeader } from '../../components/layout/PageHeader';
import { Listbox } from '../../components/ui/Listbox';
import { listCameraLocations, uploadCapture } from '../../lib/api/captures.api';
import { listProjects } from '../../lib/api/projects.api';
import { apiErrorMessage } from '../../lib/api/client';
import { cameraLocationLabel } from '../../lib/camera-locations';
import { captureKeys, captureLocationKeys, projectKeys } from '../../lib/query-keys';
import { ensureAppWorker } from '../../lib/pwa-install';
import { readSharedPhotos, removeSharedPhoto, takenAtFromName, type SharedPhoto } from '../../lib/shared-photos';

const LAST_PROJECT = 'm4os.share.project';

interface Sent { name: string; captureId: string }

/** Where a photo shared from another app lands: choose the project and camera location, then upload. */
export default function SharedCapturePage() {
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const [photos, setPhotos] = useState<SharedPhoto[] | null>(null);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [projectId, setProjectId] = useState(() => localStorage.getItem(LAST_PROJECT) ?? '');
  const [locationId, setLocationId] = useState('');
  const [phase, setPhase] = useState<ProjectPhase | ''>('');
  const [captureType, setCaptureType] = useState<CaptureType>('photo_360');
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [sent, setSent] = useState<Sent[]>([]);

  const projects = useQuery({ queryKey: projectKeys.picker(), queryFn: () => listProjects({ perPage: 100 }) });
  const list = projects.data?.data ?? [];
  // A remembered project that is no longer mine is not chosen silently.
  const project = list.some((p) => p.id === projectId) ? projectId : '';
  const locations = useQuery({ queryKey: captureLocationKeys.cameras(project), queryFn: () => listCameraLocations(project), enabled: Boolean(project) });

  useEffect(() => {
    ensureAppWorker();
    let live = true;
    readSharedPhotos().then((found) => { if (live) setPhotos(found); }).catch(() => { if (live) setPhotos([]); });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    const urls = Object.fromEntries((photos ?? []).map((p) => [p.key, URL.createObjectURL(p.file)]));
    setPreviews(urls);
    return () => Object.values(urls).forEach((u) => URL.revokeObjectURL(u));
  }, [photos]);

  function chooseProject(id: string) {
    setProjectId(id);
    setLocationId('');
    localStorage.setItem(LAST_PROJECT, id);
  }

  async function discard(key: string) {
    await removeSharedPhoto(key);
    setPhotos((all) => (all ?? []).filter((p) => p.key !== key));
  }

  async function upload() {
    setError('');
    for (const photo of photos ?? []) {
      setProgress(0);
      try {
        const capture = await uploadCapture(project, photo.file, {
          captureType,
          locationId: locationId || undefined,
          phase: phase || undefined,
          title: photo.file.name.replace(/\.[^./]+$/, ''),
          capturedAt: takenAtFromName(photo.file.name),
        }, setProgress);
        setSent((all) => [...all, { name: photo.file.name, captureId: capture.id }]);
        await discard(photo.key);
      } catch (err) {
        // Kept on the device, so Upload can be pressed again, for example once there is signal.
        setError(apiErrorMessage(err));
        break;
      }
    }
    setProgress(null);
    queryClient.invalidateQueries({ queryKey: captureKeys.all(project) });
    queryClient.invalidateQueries({ queryKey: captureLocationKeys.cameras(project) });
  }

  const busy = progress !== null;
  const waiting = photos ?? [];
  const last = sent[sent.length - 1];

  return (
    <div className="flex flex-col">
      <PageHeader eyebrow="Reality Capture" title="Send to project" subtitle="Photo received from your phone" />
      <div className="p-4 space-y-4 max-w-xl w-full">
        {photos === null ? (
          <p className="text-sm text-ink-500">Loading…</p>
        ) : waiting.length === 0 && sent.length === 0 ? (
          <div className="panel p-8 text-center text-sm text-ink-500 space-y-4">
            <p role="status">
              {params.get('failed') ? 'The photo could not be received. Share it again.' : 'No photo is waiting. In VYRA, open a panorama and press Send to M4OS.'}
            </p>
            <Link className="btn-secondary inline-flex !py-2" to="/projects">Go to projects</Link>
          </div>
        ) : null}

        {waiting.map((p) => (
          <figure key={p.key} className="panel overflow-hidden">
            {previews[p.key] && <img src={previews[p.key]} alt={p.file.name} className="w-full max-h-56 object-contain bg-base-950" />}
            <figcaption className="flex items-center gap-2 px-4 py-2 text-xs">
              <span className="flex-1 truncate">{p.file.name}</span>
              <button type="button" className="btn-ghost !py-2" disabled={busy} onClick={() => void discard(p.key)}>Discard</button>
            </figcaption>
          </figure>
        ))}

        {waiting.length > 0 && (
          <>
            <div>
              <label className="field-label" htmlFor="project">Project</label>
              <Listbox id="project" className="field-input" value={project} disabled={busy} onChange={(e) => chooseProject(e.target.value)}>
                <option value="">Choose a project</option>
                {list.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Listbox>
              {projects.isError && <p role="alert" className="field-error">{apiErrorMessage(projects.error)}</p>}
            </div>
            <div>
              <label className="field-label" htmlFor="location">Camera location</label>
              <Listbox id="location" className="field-input" value={locationId} disabled={!project || busy} onChange={(e) => setLocationId(e.target.value)}>
                <option value="">Unassigned</option>
                {(locations.data ?? []).map((l) => <option key={l.id} value={l.id}>{cameraLocationLabel(l)}</option>)}
              </Listbox>
              {locations.isError && <p role="alert" className="field-error">{apiErrorMessage(locations.error)}</p>}
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="field-label" htmlFor="type">Photo type</label>
                <Listbox id="type" className="field-input" value={captureType} disabled={busy} onChange={(e) => setCaptureType(e.target.value as CaptureType)}>
                  <option value="photo_360">360° photo</option>
                  <option value="photo_standard">Standard photo</option>
                </Listbox>
              </div>
              <div>
                <label className="field-label" htmlFor="phase">Phase</label>
                <Listbox id="phase" className="field-input" value={phase} disabled={busy} onChange={(e) => setPhase(e.target.value as ProjectPhase | '')}>
                  <option value="">Unspecified</option>
                  {PROJECT_PHASES.map((p) => <option key={p} value={p}>{PROJECT_PHASE_LABELS[p]}</option>)}
                </Listbox>
              </div>
            </div>
            {error && <p role="alert" className="field-error">{error} The photo is still on this phone.</p>}
            <button type="button" className="btn-primary w-full" disabled={!project || busy} onClick={() => void upload()}>
              {busy ? `Uploading… ${progress}%` : 'Upload'}
            </button>
          </>
        )}

        {sent.length > 0 && (
          <div className="panel p-4 space-y-4 text-sm">
            <p role="status" className="text-ok font-medium">{sent.length === 1 ? 'Photo uploaded.' : `${sent.length} photos uploaded.`}</p>
            <Link
              className="btn-primary inline-flex"
              to={locationId ? `/projects/${project}/reality?location=${locationId}&capture=${last.captureId}` : `/projects/${project}/captures`}
            >
              {locationId ? 'Open in BIM + Reality' : 'Open captures'}
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
