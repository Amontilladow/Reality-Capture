import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { addEvidenceCapture, type IssueDetailItem, type IssueEvidence } from '../../lib/api/issues.api';
import { listCaptures } from '../../lib/api/captures.api';
import { EvidenceUpload } from './EvidenceUpload';
import { FileAttachmentLink } from '../file-viewer/FileAttachmentLink';
import { isIssueImage } from '@engineeringos/types';
import { useProjectAccess } from '../../lib/hooks/use-project-access';
import { CaptureGrid } from '../captures/CaptureGrid';
import { AnimatedButton } from '../ui/AnimatedIcon';
import aCamera from 'react-useanimations/lib/camera';
import { issueKeys } from '../../lib/issue-queries';
import { captureKeys } from '../../lib/query-keys';

type PinCapture = Awaited<ReturnType<typeof listCaptures>>['data'][number];

/**
 * Evidence attached to the issue (F5: at least one is required before it can
 * be closed, enforced server-side), the picker to attach a capture, photos
 * from the pin it was raised from, and the 3D view screenshot.
 */
export function IssueEvidenceSection({
  projectId,
  issueId,
  issue,
  evidence,
  evidenceLoading,
  pinCaptures,
}: {
  projectId: string;
  issueId: string;
  issue: IssueDetailItem;
  evidence: IssueEvidence[] | undefined;
  evidenceLoading: boolean;
  pinCaptures: PinCapture[] | undefined;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const can = useProjectAccess(projectId);

  return (
    <section className="panel p-6 space-y-4">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-base font-bold text-ink-100">
          Evidence <span className="ml-2 text-xs font-normal text-ink-500">{evidence?.length ?? 0}</span>
        </h2>
        {pickerOpen ? (
          <button onClick={() => setPickerOpen(false)} className="btn-secondary">Cancel</button>
        ) : (
          <AnimatedButton animation={aCamera} onClick={() => setPickerOpen(true)} className="btn-secondary">Attach a capture</AnimatedButton>
        )}
      </div>
      {can.issuesEdit && <EvidenceUpload projectId={projectId} issueId={issueId} />}
      {!evidenceLoading && (evidence?.length ?? 0) === 0 && (
        <p className="text-xs text-ink-500">No evidence attached yet. Required before this issue can be closed.</p>
      )}
      {(evidence?.length ?? 0) > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {evidence!.map((e) => (
            <div key={e.id} className="space-y-2">
              {e.fileUrl && e.fileName && !isIssueImage(e.fileName)
                ? <FileAttachmentLink url={e.fileUrl} name={e.fileName} className="w-full aspect-[4/3] flex items-center justify-center rounded-xl bg-base-700 border border-ink-100/10 text-xs uppercase text-blueprint underline">{e.fileName.split('.').pop()}</FileAttachmentLink>
                : e.fileUrl && e.fileName
                ? <FileAttachmentLink url={e.fileUrl} name={e.fileName} className="block"><img src={e.fileUrl} alt={e.fileName} loading="lazy" className="w-full aspect-[4/3] object-cover rounded-xl border border-ink-100/10" /></FileAttachmentLink>
                : e.thumbnailUrl
                ? <img src={e.thumbnailUrl} alt="" loading="lazy" className="w-full aspect-[4/3] object-cover rounded-xl border border-ink-100/10" />
                : <div className="w-full aspect-[4/3] rounded-xl bg-base-700 border border-ink-100/10" />}
              <div className="text-xs text-ink-500 truncate">{e.fileName ?? e.title ?? e.addedByName}</div>
            </div>
          ))}
        </div>
      )}
      {pickerOpen && <EvidencePicker projectId={projectId} issueId={issueId} onDone={() => setPickerOpen(false)} />}

      {/* Photos from the pin this issue was raised from; distinct from
          the evidence above (issue_captures, manually attached). */}
      {issue.locationId && (pinCaptures?.length ?? 0) > 0 && (
        <div className="pt-4 border-t border-ink-100/10">
          <div className="field-label">Photos from the pin ({pinCaptures!.length})</div>
          <CaptureGrid projectId={projectId} captures={pinCaptures!} />
        </div>
      )}
      {/* View-state screenshot, captured automatically when the issue was raised from the viewer. */}
      {issue.screenshotUrl && (
        <div className="pt-4 border-t border-ink-100/10">
          <div className="field-label">3D view at time of report</div>
          <img src={issue.screenshotUrl} alt="BIM viewer screenshot captured when this issue was raised" loading="lazy" className="w-full max-w-md rounded-xl border border-ink-100/10" />
        </div>
      )}
    </section>
  );
}

function EvidencePicker({ projectId, issueId, onDone }: { projectId: string; issueId: string; onDone: () => void }) {
  const queryClient = useQueryClient();
  const capturesQuery = useQuery({
    queryKey: captureKeys.picker(projectId),
    queryFn: () => listCaptures(projectId, { perPage: 30 }),
  });

  const attachMutation = useMutation({
    mutationFn: (captureId: string) => addEvidenceCapture(projectId, issueId, captureId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: issueKeys.activities(projectId, issueId) });
      queryClient.invalidateQueries({ queryKey: issueKeys.evidence(projectId, issueId) });
      onDone();
    },
  });

  return (
    <div className="panel p-4 mb-4 max-h-56 overflow-y-auto">
      {capturesQuery.isLoading && <p className="text-xs text-ink-500">Loading captures…</p>}
      {capturesQuery.data?.data.length === 0 && <p className="text-xs text-ink-500">No captures uploaded on this project yet.</p>}
      <div className="space-y-2">
        {(capturesQuery.data?.data ?? []).map((c) => (
          <button
            key={c.id}
            onClick={() => attachMutation.mutate(c.id)}
            disabled={attachMutation.isPending}
            className="w-full text-left text-xs px-2 py-2 rounded hover:bg-base-700 flex items-center justify-between"
          >
            <span className="truncate">{c.title || c.captureType}</span>
            <span className="text-ink-500 shrink-0 ml-2">{new Date(c.capturedAt).toLocaleDateString()}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
