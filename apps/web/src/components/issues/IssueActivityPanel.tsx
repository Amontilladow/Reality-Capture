import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { IssueStatus } from '@engineeringos/types';
import { addComment, uploadIssueAttachment } from '../../lib/api/issues.api';
import { STATUS_LABELS, formatDateTime, activityActor } from '../../lib/constants/issue-constants';
import { apiErrorMessage } from '../../lib/api/client';
import { AnimatedButton, WithAnimatedIcon } from '../ui/AnimatedIcon';
import aSend from 'react-useanimations/lib/send';
import aPaperclip from 'react-useanimations/lib/paperclip';
import { TakePhotoButton } from '../ui/TakePhotoButton';
import { formatBytes } from '../../lib/format';
import { issueKeys } from '../../lib/issue-queries';
import { PaperclipIcon } from '../ui/icons';
import { FileAttachmentLink } from '../file-viewer/FileAttachmentLink';
import type { IssueActivityRow } from './issue-detail-shared';

/** The issue's activity history with the comment box and file / photo attachments (the body of "Activity & comments"). */
export function IssueActivityPanel({
  projectId,
  issueId,
  activities,
}: {
  projectId: string;
  issueId: string;
  activities: IssueActivityRow[] | undefined;
}) {
  const queryClient = useQueryClient();
  const [comment, setComment] = useState('');
  const [attachComment, setAttachComment] = useState('');

  const commentMutation = useMutation({
    mutationFn: () => addComment(projectId, issueId, comment.trim()),
    onSuccess: () => {
      setComment('');
      queryClient.invalidateQueries({ queryKey: issueKeys.activities(projectId, issueId) });
    },
  });

  const attachMutation = useMutation({
    mutationFn: (file: File) => uploadIssueAttachment(projectId, issueId, file, attachComment || undefined),
    onSuccess: () => {
      setAttachComment('');
      queryClient.invalidateQueries({ queryKey: issueKeys.activities(projectId, issueId) });
    },
  });

  return (
    <>
    <div className="space-y-2 mb-4">
      {(activities ?? []).map((a) => (
        <div key={a.id} className="rounded-xl bg-ink-100/[0.03] border border-ink-100/10 p-4 text-sm">
          <div className="flex items-center gap-2 text-xs text-ink-500 mb-2">
            <span className="font-medium text-ink-300">{activityActor(a.activityType, a.performedByName)}</span>
            <span>{activityLabel(a.activityType, a.fromValue, a.toValue)}</span>
            <span className="ml-auto">{formatDateTime(a.createdAt)}</span>
          </div>
          {a.content && <p className="text-ink-100">{a.content}</p>}
          {a.attachmentName && (
            a.attachmentReadUrl ? (
              <FileAttachmentLink url={a.attachmentReadUrl} name={a.attachmentName} className="mt-2 flex items-center gap-2 text-xs text-blueprint hover:text-blueprint-hover bg-base-700/40 rounded px-2 py-2 w-fit">
                <PaperclipIcon className="w-3.5 h-3.5" strokeWidth={1.8} />
                <span className="underline">{a.attachmentName}</span>
                {a.attachmentSizeBytes != null && (
                  // Number() is a guard only: the API now parses Postgres int8 as numbers (apps/api database.module.ts, int8AsNumber).
                  <span className="text-ink-500">({formatBytes(Number(a.attachmentSizeBytes))})</span>
                )}
              </FileAttachmentLink>
            ) : (
              // Defensive fallback: attachmentReadUrl absent: render name+size as plain,
              // non-clickable text instead of a dead link.
              <div className="mt-2 flex items-center gap-2 text-xs text-ink-300 bg-base-700/40 rounded px-2 py-2 w-fit">
                <PaperclipIcon className="w-3.5 h-3.5" strokeWidth={1.8} />
                <span>{a.attachmentName}</span>
                {a.attachmentSizeBytes != null && <span className="text-ink-500">({formatBytes(Number(a.attachmentSizeBytes))})</span>}
              </div>
            )
          )}
        </div>
      ))}
      {activities?.length === 0 && <p className="text-sm text-ink-500">No activity yet.</p>}
    </div>
    <div className="flex gap-2 mb-2">
      <input
        className="field-input"
        placeholder="Add a comment…"
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && comment.trim()) commentMutation.mutate(); }}
      />
      <AnimatedButton animation={aSend} onClick={() => commentMutation.mutate()} disabled={!comment.trim() || commentMutation.isPending} className="btn-primary">Send</AnimatedButton>
    </div>
    {commentMutation.isError && <p className="field-error">{apiErrorMessage(commentMutation.error)}</p>}
    <div className="flex items-center gap-2">
      <input className="field-input flex-1" placeholder="Attachment note (optional)…" value={attachComment} onChange={(e) => setAttachComment(e.target.value)} />
      <WithAnimatedIcon animation={aPaperclip} interaction="hover-replay">
        {(ev, icon) => (
      <label {...ev} className="btn-secondary cursor-pointer shrink-0">
        {icon}
        {attachMutation.isPending ? 'Uploading…' : 'Attach file'}
        <input
          type="file"
          className="hidden"
          disabled={attachMutation.isPending}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) attachMutation.mutate(file);
            e.target.value = '';
          }}
        />
      </label>
        )}
      </WithAnimatedIcon>
      <TakePhotoButton
        className="btn-secondary shrink-0"
        disabled={attachMutation.isPending}
        onPhoto={(file) => attachMutation.mutate(file)}
      />
    </div>
    {attachMutation.isError && <p className="field-error">{apiErrorMessage(attachMutation.error)}</p>}
    </>
  );
}

// A panel whose body opens on demand: secondary information (activity,
// email history) stays one line until someone asks for it.
function activityLabel(type: string, from?: string, to?: string): string {
  // Status codes read as words (user test 19 Dec 2026: "under_review" was shown raw).
  const word = (code?: string) => (code && STATUS_LABELS[code as IssueStatus]) || code?.replace(/_/g, ' ') || '?';
  if (type === 'status_change') return `changed status: ${word(from)} → ${word(to)}`;
  if (type === 'status_force') return `force-changed status: ${word(from)} → ${word(to)}`;
  if (type === 'capture_added') return 'attached a photo';
  if (type === 'assigned') return 'assigned the issue';
  if (type === 'closed') return 'closed the issue';
  if (type === 'forward') return 'forwarded the issue';
  if (type === 'reopened') return 'reopened the issue';
  if (type === 'first_opened') return 'opened the issue';
  if (type === 'corrective_action') return 'submitted the corrective action';
  if (type === 'verified_resolved') return 'verified the work and marked it RESOLVED';
  if (type === 'verification_rejected') return 'rejected the corrective action and reopened the issue';
  if (type === 'auto_warning') return 'sent an automatic deadline warning';
  if (type === 'manual_warning') return 'sent a manual warning';
  if (type === 'reminder') return 'sent a reminder';
  return 'commented';
}
