import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { ProjectMember } from '@engineeringos/types';
import { forwardIssue, type IssueDetailItem } from '../../lib/api/issues.api';
import { STATUS_LABELS } from '../../lib/constants/issue-constants';
import { apiErrorMessage } from '../../lib/api/client';
import { AnimatedButton } from '../ui/AnimatedIcon';
import aSend from 'react-useanimations/lib/send';
import { memberLabel } from './issue-detail-shared';

/**
 * Forward / Reassign dialog. Stays mounted while the issue is shown (rendering
 * nothing while closed), so a half-filled choice survives closing and reopening.
 */
export function IssueForwardDialog({
  open,
  projectId,
  issueId,
  issue,
  members,
  creatorName,
  onClose,
  onForwarded,
}: {
  open: boolean;
  projectId: string;
  issueId: string;
  issue: IssueDetailItem;
  members: ProjectMember[];
  creatorName: string;
  onClose: () => void;
  onForwarded: () => void;
}) {
  const [forwardTo, setForwardTo] = useState('');
  const [forwardComment, setForwardComment] = useState('');
  const [memberFilter, setMemberFilter] = useState('');

  const forwardMutation = useMutation({
    mutationFn: () => forwardIssue(projectId, issueId, { toUserId: forwardTo, comment: forwardComment || undefined }),
    onSuccess: () => {
      onForwarded();
      setForwardTo('');
      setForwardComment('');
    },
  });

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="forward-title">
      <div className="w-full max-w-lg bg-base-800 border border-ink-100/15 rounded-t-card sm:rounded-card shadow-2xl flex flex-col max-h-[90vh]">
        <div className="px-6 py-4 border-b border-ink-100/10 flex items-center justify-between">
          <h2 id="forward-title" className="text-base font-bold text-ink-100">Forward / Reassign {issue.issueNumber ?? ''}</h2>
          <button onClick={onClose} className="btn-ghost" aria-label="Close">Close</button>
        </div>
        <div className="p-4 sm:p-6 space-y-4 overflow-y-auto">
          <dl className="rounded-xl bg-ink-100/[0.03] border border-ink-100/10 p-4 text-xs space-y-2">
            <div className="flex justify-between gap-4"><dt className="text-ink-500">Current assignee</dt><dd className="text-ink-100 font-semibold">{issue.assignedToName ?? 'Not assigned'}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-ink-500">Creator (unchanged)</dt><dd className="text-ink-100">{creatorName}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-ink-500">Status (kept)</dt><dd className="text-ink-100">{STATUS_LABELS[issue.status]}</dd></div>
          </dl>
          <div>
            <label htmlFor="fwd-filter" className="block text-xs font-semibold text-ink-300 mb-2">New assignee</label>
            <input id="fwd-filter" className="field-input" placeholder="Filter by name or email…" value={memberFilter} onChange={(e) => setMemberFilter(e.target.value)} />
          </div>
          <ul className="space-y-2 max-h-52 overflow-y-auto" role="radiogroup" aria-label="New assignee">
            {members
              .filter((m) => m.userId !== issue.assignedTo)
              .filter((m) => `${memberLabel(m)} ${m.email ?? ''}`.toLowerCase().includes(memberFilter.trim().toLowerCase()))
              .map((m) => (
                <li key={m.userId}>
                  <button type="button" role="radio" aria-checked={forwardTo === m.userId} onClick={() => setForwardTo(m.userId)}
                    className={`w-full min-h-[44px] px-4 rounded-xl border text-left text-sm flex items-center justify-between ${forwardTo === m.userId ? 'border-blueprint bg-blueprint/10 text-ink-100' : 'border-ink-100/10 text-ink-300 hover:border-ink-100/25'}`}>
                    <span className="truncate">{memberLabel(m)}</span>
                    <span className={`h-4 w-4 rounded-full border-2 shrink-0 ${forwardTo === m.userId ? 'border-blueprint bg-blueprint' : 'border-ink-500'}`} />
                  </button>
                </li>
              ))}
          </ul>
          <div>
            <label htmlFor="fwd-note" className="block text-xs font-semibold text-ink-300 mb-2">Why are you forwarding it? (kept in the history)</label>
            <textarea id="fwd-note" rows={2} className="field-input" placeholder="Optional note…" value={forwardComment} onChange={(e) => setForwardComment(e.target.value)} />
          </div>
          {forwardMutation.isError && <p className="field-error">{apiErrorMessage(forwardMutation.error)}</p>}
        </div>
        <div className="px-6 py-4 border-t border-ink-100/10 flex justify-end gap-2">
          <button onClick={onClose} className="btn-secondary">Cancel</button>
          <AnimatedButton animation={aSend} onClick={() => forwardMutation.mutate()} disabled={!forwardTo || forwardMutation.isPending} className="btn-primary">
            {forwardMutation.isPending ? 'Forwarding…' : 'Confirm forward'}
          </AnimatedButton>
        </div>
      </div>
    </div>
  );
}
