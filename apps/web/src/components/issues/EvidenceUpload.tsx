import { useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ISSUE_EVIDENCE_ACCEPT } from '@engineeringos/types';
import { uploadIssueAttachment } from '../../lib/api/issues.api';
import { apiErrorMessage } from '../../lib/api/client';
import { issueKeys } from '../../lib/issue-queries';
import { TakePhotoButton } from '../ui/TakePhotoButton';
import { isTouchDevice } from '../../lib/is-touch-device';

/** Photos, videos and scanned documents straight onto an issue; they count as its evidence. */
export function EvidenceUpload({ projectId, issueId, onUploaded }: { projectId: string; issueId: string; onUploaded?: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const camcorder = useRef<HTMLInputElement>(null);
  const client = useQueryClient();
  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      // One at a time: a failure says which file, and those before it stay attached.
      for (const file of files) await uploadIssueAttachment(projectId, issueId, file);
    },
    onSuccess: () => onUploaded?.(),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: issueKeys.activities(projectId, issueId) });
      void client.invalidateQueries({ queryKey: issueKeys.evidence(projectId, issueId) });
    },
  });

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary min-h-[44px]" disabled={upload.isPending} onClick={() => input.current?.click()}>
          {upload.isPending ? 'Uploading…' : 'Upload photo, video or document'}
        </button>
        <TakePhotoButton className="btn-secondary min-h-[44px]" disabled={upload.isPending} onPhoto={(file) => upload.mutate([file])} />
        {isTouchDevice() && (
          // Some Android file choosers offer no camera for video, so phones get their own button.
          <>
            <button type="button" className="btn-secondary min-h-[44px]" disabled={upload.isPending} onClick={() => camcorder.current?.click()}>Record video</button>
            <input
              ref={camcorder}
              type="file"
              accept="video/*"
              capture="environment"
              aria-label="Record video"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) upload.mutate([file]);
              }}
            />
          </>
        )}
        <input
          ref={input}
          type="file"
          multiple
          accept={ISSUE_EVIDENCE_ACCEPT}
          aria-label="Upload evidence files"
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            if (files.length) upload.mutate(files);
          }}
        />
      </div>
      {upload.isError && <p className="field-error">{apiErrorMessage(upload.error)}</p>}
    </div>
  );
}
