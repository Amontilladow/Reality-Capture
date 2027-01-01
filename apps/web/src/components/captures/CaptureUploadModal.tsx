import { useCallback, useState } from 'react';
import { useDropzone } from 'react-dropzone';
import { useQueryClient } from '@tanstack/react-query';
import type { CaptureType, Location, ProjectPhase } from '@engineeringos/types';
import { PROJECT_PHASES, PROJECT_PHASE_LABELS } from '@engineeringos/types';
import { Modal } from '../ui/Modal';
import { uploadCapture } from '../../lib/api/captures.api';
import { apiErrorMessage } from '../../lib/api/client';
import { Listbox } from '../ui/Listbox';
import { UploadIcon } from '../ui/icons';
import { captureKeys, captureLocationKeys } from '../../lib/query-keys';

interface QueuedFile {
  id: string;
  file: File;
  progress: number;
  status: 'queued' | 'uploading' | 'done' | 'error';
  error?: string;
}

export function CaptureUploadModal({
  open,
  onClose,
  projectId,
  locations,
  defaultLocationId,
}: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  locations: Location[];
  defaultLocationId?: string;
}) {
  const queryClient = useQueryClient();
  const [files, setFiles] = useState<QueuedFile[]>([]);
  const [captureType, setCaptureType] = useState<CaptureType>('photo_360');
  const [locationId, setLocationId] = useState<string>(defaultLocationId ?? '');
  const [phase, setPhase] = useState<ProjectPhase | ''>('');
  const [uploading, setUploading] = useState(false);

  const onDrop = useCallback((accepted: File[]) => {
    setFiles((prev) => [
      ...prev,
      ...accepted.map((file) => ({
        id: `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`,
        file,
        progress: 0,
        status: 'queued' as const,
      })),
    ]);
  }, []);

  const [rejected, setRejected] = useState('');
  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    onDropAccepted: () => setRejected(''),
    onDropRejected: (files) => setRejected(files.some((f) => /\.ins[pv]$/i.test(f.file.name))
      ? 'Insta360 .insp and .insv files are unstitched. Export them from Insta360 Studio or the app as a 360° JPEG or MP4, then upload that.'
      : `Not added: ${files.map((f) => f.file.name).join(', ')}. Use JPEG, PNG, WebP, MP4 or MOV.`),
    accept: { 'image/*': [], 'video/*': [] },
  });

  function removeFile(id: string) {
    setFiles((prev) => prev.filter((f) => f.id !== id));
  }

  async function startUpload() {
    setUploading(true);
    for (const qf of files) {
      if (qf.status === 'done') continue;
      setFiles((prev) => prev.map((f) => (f.id === qf.id ? { ...f, status: 'uploading' } : f)));
      try {
        await uploadCapture(
          projectId,
          qf.file,
          {
            // The file decides video vs photo; the selector only says which kind of photo.
            captureType: qf.file.type.startsWith('video/') ? 'video' : captureType,
            locationId: locationId || undefined,
            // No title field in this quick-upload flow; default to the
            // filename rather than leaving every capture "Untitled".
            title: qf.file.name.replace(/\.[^./]+$/, ''),
            phase: phase || undefined,
          },
          (pct) => setFiles((prev) => prev.map((f) => (f.id === qf.id ? { ...f, progress: pct } : f))),
        );
        setFiles((prev) => prev.map((f) => (f.id === qf.id ? { ...f, status: 'done', progress: 100 } : f)));
      } catch (err) {
        setFiles((prev) =>
          prev.map((f) => (f.id === qf.id ? { ...f, status: 'error', error: apiErrorMessage(err) } : f)),
        );
      }
    }
    setUploading(false);
    queryClient.invalidateQueries({ queryKey: captureKeys.all(projectId) });
    queryClient.invalidateQueries({ queryKey: captureLocationKeys.cameras(projectId) });
  }

  function handleClose() {
    if (uploading) return;
    setFiles([]);
    onClose();
  }

  const allDone = files.length > 0 && files.every((f) => f.status === 'done' || f.status === 'error');

  return (
    <Modal open={open} onClose={handleClose} title="Upload captures">
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="field-label" htmlFor="captureType">Photo type</label>
            <Listbox
              id="captureType"
              className="field-input"
              value={captureType}
              onChange={(e) => setCaptureType(e.target.value as CaptureType)}
            >
              <option value="photo_360">360° photo</option>
              <option value="photo_standard">Standard photo</option>
            </Listbox>
          </div>
          <div>
            <label className="field-label" htmlFor="locationId">Location</label>
            <Listbox
              id="locationId"
              className="field-input"
              value={locationId}
              onChange={(e) => setLocationId(e.target.value)}
            >
              <option value="">Unassigned</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </Listbox>
          </div>
        </div>

        <div>
          <label className="field-label" htmlFor="phase">Phase</label>
          <Listbox
            id="phase"
            className="field-input"
            value={phase}
            onChange={(e) => setPhase(e.target.value as ProjectPhase | '')}
          >
            <option value="">Unspecified</option>
            {PROJECT_PHASES.map((p) => (
              <option key={p} value={p}>{PROJECT_PHASE_LABELS[p]}</option>
            ))}
          </Listbox>
        </div>

        <div
          {...getRootProps()}
          className={`rounded border-2 border-dashed px-6 py-10 text-center cursor-pointer transition-colors ${
            isDragActive ? 'border-blueprint bg-blueprint/5' : 'border-base-600 hover:border-base-500'
          }`}
        >
          <input {...getInputProps()} />
          <UploadIcon strokeWidth={1.6} className="w-6 h-6 mx-auto mb-2 text-ink-500" />
          <p className="text-sm text-ink-300">Drag files here, or click to browse</p>
          <p className="text-xs text-ink-500 mt-2">JPEG, PNG or WebP photos and MP4 or MOV video. Video files are filed as video.</p>
        </div>
        {rejected && <p role="alert" className="field-error">{rejected}</p>}

        {files.length > 0 && (
          <div className="space-y-2 max-h-48 overflow-y-auto pr-2">
            {files.map((f) => (
              <div key={f.id} className="flex items-center gap-4 text-xs">
                <span className="flex-1 truncate">{f.file.name}</span>
                {f.status === 'queued' && !uploading && (
                  <button onClick={() => removeFile(f.id)} className="text-ink-500 hover:text-danger">
                    Remove
                  </button>
                )}
                {(f.status === 'uploading' || f.status === 'done') && (
                  <div className="w-24 h-1.5 rounded-full bg-base-700 overflow-hidden shrink-0">
                    <div
                      className={`h-full ${f.status === 'done' ? 'bg-ok' : 'bg-blueprint'}`}
                      style={{ width: `${f.progress}%` }}
                    />
                  </div>
                )}
                {f.status === 'error' && <span className="text-danger shrink-0">{f.error ?? 'Failed'}</span>}
              </div>
            ))}
          </div>
        )}

        <div className="flex gap-2 pt-2">
          <button type="button" onClick={handleClose} className="btn-secondary flex-1" disabled={uploading}>
            {allDone ? 'Done' : 'Cancel'}
          </button>
          <button
            type="button"
            onClick={startUpload}
            className="btn-primary flex-1"
            disabled={files.length === 0 || uploading || allDone}
          >
            {uploading ? 'Uploading…' : `Upload ${files.length || ''}`.trim()}
          </button>
        </div>
      </div>
    </Modal>
  );
}

