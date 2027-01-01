import { useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '../../components/layout/PageHeader';
import { PageTabs, captureTabs } from '../../components/layout/PageTabs';
import { GetVyraButton } from '../../components/captures/GetVyraButton';
import { CameraMap } from '../../components/captures/CameraMap';
import { CaptureLibrary } from '../../components/captures/CaptureLibrary';
import { UploadIcon } from '../../components/ui/icons';
import { getProject } from '../../lib/api/projects.api';
import { projectKeys } from '../../lib/query-keys';
import { REALITY_EYEBROW } from '../../lib/reality';
import { useProjectAccess } from '../../lib/hooks/use-project-access';

// Captures has two views: the library of site media (photos, 360s, video) and the camera map, where
// camera positions are placed on floor plans. A link carrying drawingId or pinId opens the map.
export default function CapturesPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'map' || params.has('drawingId') || params.has('pinId') ? 'map' : 'library';
  const [uploadOpen, setUploadOpen] = useState(false);
  const project = useQuery({ queryKey: projectKeys.detail(projectId), queryFn: () => getProject(projectId!), enabled: Boolean(projectId) });

  const can = useProjectAccess(projectId);
  if (!projectId) return null;

  return (
    <>
      <PageHeader
        tabs={<PageTabs label="Reality Capture" tabs={captureTabs(projectId)} />}
        eyebrow={REALITY_EYEBROW}
        title="Captures"
        subtitle={project.data?.name}
        actions={
          <div className="flex flex-wrap items-center gap-2 md:justify-end">
            <GetVyraButton />
            <div role="group" aria-label="View" className="flex rounded-full ring-1 ring-inset ring-base-600 p-0">
              {(['library', 'map'] as const).map((v) => (
                <button key={v} aria-pressed={view === v} onClick={() => { setUploadOpen(false); setParams(v === 'map' ? { view: 'map' } : {}, { replace: true }); }}
                  className={`whitespace-nowrap rounded-full px-4 py-2 text-xs font-semibold ${view === v ? 'bg-blueprint/15 text-ink-100' : 'text-ink-500 hover:text-ink-100'}`}>
                  {v === 'library' ? 'Library' : 'Camera map'}
                </button>
              ))}
            </div>
            {(view === 'map' ? can.floorPlansCreate : can.capturesCreate) && (
              <button onClick={() => setUploadOpen(true)} className="btn-primary [&>svg]:shrink-0">
                <UploadIcon /> {view === 'map' ? 'Upload plan' : 'Upload captures'}
              </button>
            )}
          </div>
        }
      />
      {view === 'map'
        ? <CameraMap projectId={projectId} uploadOpen={uploadOpen} onCloseUpload={() => setUploadOpen(false)} />
        : <CaptureLibrary projectId={projectId} uploadOpen={uploadOpen} onCloseUpload={() => setUploadOpen(false)} />}
    </>
  );
}
