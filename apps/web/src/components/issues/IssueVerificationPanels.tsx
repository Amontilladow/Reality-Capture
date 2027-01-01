import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { submitCorrectiveAction, verifyIssue, type IssueDetailItem } from '../../lib/api/issues.api';
import { formatDateTime } from '../../lib/constants/issue-constants';
import { apiErrorMessage } from '../../lib/api/client';
import { EvidenceUpload } from './EvidenceUpload';
import { AnimatedButton } from '../ui/AnimatedIcon';
import aCheckCircle from 'react-useanimations/lib/checkCircle';
import aReopen from 'react-useanimations/lib/rotateCcw';
import type { IssueActivityRow } from './issue-detail-shared';

// The issue's closure loop: the assignee submits a corrective action, the
// creator verifies it (RESOLVED or reopen with a reason), and everyone else
// sees a read-only record. Statuses are automatic; these are the only
// status-moving actions a person takes. Each card stays mounted while the
// issue is shown and renders nothing when it does not apply, so a draft
// survives the card being hidden and shown again.

/** D. Corrective action: only the person it is assigned to (or an authorised engineer) sees the form. */
export function IssueCorrectiveActionCard({
  visible,
  projectId,
  issueId,
  issue,
  latestRejection,
  creatorName,
  onSubmitted,
}: {
  visible: boolean;
  projectId: string;
  issueId: string;
  issue: IssueDetailItem;
  latestRejection: IssueActivityRow | undefined;
  creatorName: string;
  onSubmitted: () => void;
}) {
  const [actionText, setActionText] = useState('');
  const [actionNote, setActionNote] = useState('');

  const submitMutation = useMutation({
    mutationFn: () => submitCorrectiveAction(projectId, issueId, { action: actionText.trim(), comment: actionNote.trim() || undefined }),
    onSuccess: () => { setActionText(''); setActionNote(''); onSubmitted(); },
  });

  if (!visible) return null;

  return (
    <section id="corrective-card" className="panel p-6 space-y-4">
      <h2 className="text-base font-bold text-ink-100">Corrective action</h2>
      {issue.status === 'reopened' && latestRejection && (
        <div className="rounded-xl border border-danger/50 bg-danger/10 p-4">
          <div className="flex items-center justify-between gap-2 text-eyebrow font-semibold uppercase tracking-wider text-danger">
            <span>Rejected by {latestRejection.performedByName ?? creatorName}</span>
            <span className="font-normal normal-case text-ink-300">{formatDateTime(latestRejection.createdAt)}</span>
          </div>
          <p className="mt-2 text-sm font-medium text-ink-100 whitespace-pre-line">{latestRejection.content}</p>
        </div>
      )}
      <p className="text-sm text-ink-300">Describe what was done to fix this. Add a photo or video of the completed work, or the remedy as a PDF, then submit. {issue.createdByName ?? 'The creator'} will verify it.</p>
      <EvidenceUpload projectId={projectId} issueId={issueId} onUploaded={() => submitMutation.reset()} />
      <textarea className="field-input min-h-[96px]" aria-label="Corrective action taken" placeholder="What was done to fix this issue?" value={actionText} onChange={(e) => setActionText(e.target.value)} />
      <input className="field-input" aria-label="Additional comment" placeholder="Optional comment…" value={actionNote} onChange={(e) => setActionNote(e.target.value)} />
      <AnimatedButton animation={aCheckCircle} onClick={() => submitMutation.mutate()} disabled={actionText.trim().length < 5 || submitMutation.isPending} className="btn-primary w-full sm:w-auto">
        {submitMutation.isPending ? 'Submitting…' : 'Submit for verification'}
      </AnimatedButton>
      {submitMutation.isError && <p className="field-error">{apiErrorMessage(submitMutation.error)}</p>}
    </section>
  );
}

/** Read-only record of the closure loop, for everyone who has nothing to do. */
export function IssueCorrectiveRecord({
  issue,
  latestCorrective,
  latestVerified,
  creatorName,
}: {
  issue: IssueDetailItem;
  latestCorrective: IssueActivityRow;
  latestVerified: IssueActivityRow | undefined;
  creatorName: string;
}) {
  return (
    <section className="panel p-6 space-y-4" aria-label="Corrective action record">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-base font-bold text-ink-100">Corrective action record</h2>
        <span className="text-xs text-ink-500">{issue.status === 'resolved' ? 'Verified' : issue.status === 'pending_verification' ? 'Awaiting verification' : 'Latest submission'}</span>
      </div>
      <div className="rounded-xl bg-ink-100/[0.03] border border-ink-100/10 p-4">
        <div className="text-xs text-ink-500">{latestCorrective.performedByName ?? 'The assignee'} · {formatDateTime(latestCorrective.createdAt)}</div>
        <p className="mt-2 text-sm text-ink-100 whitespace-pre-line">{latestCorrective.content}</p>
      </div>
      {issue.status === 'resolved' && latestVerified && (
        <p className="text-sm text-ok">Verified and resolved by {latestVerified.performedByName ?? creatorName} on {formatDateTime(latestVerified.createdAt)}.</p>
      )}
    </section>
  );
}

/** Verification: strictly the person who opened the issue. */
export function IssueVerificationCard({
  visible,
  projectId,
  issueId,
  issue,
  latestCorrective,
  evidenceCount,
  onVerified,
}: {
  visible: boolean;
  projectId: string;
  issueId: string;
  issue: IssueDetailItem;
  latestCorrective: IssueActivityRow | undefined;
  evidenceCount: number;
  onVerified: () => void;
}) {
  const [verifyComment, setVerifyComment] = useState('');
  const [rejecting, setRejecting] = useState(false);

  const verifyMutation = useMutation({
    mutationFn: (decision: 'resolve' | 'reopen') => verifyIssue(projectId, issueId, { decision, comment: verifyComment.trim() || undefined }),
    onSuccess: () => { setVerifyComment(''); setRejecting(false); onVerified(); },
  });

  if (!visible) return null;

  return (
    <section id="verification-card" className="panel p-6 space-y-4 border-ok/30">
      <h2 className="text-base font-bold text-ink-100">Verify the corrective action</h2>
      {latestCorrective && (
        <div className="rounded-xl bg-ink-100/[0.03] border border-ink-100/10 p-4">
          <div className="text-eyebrow font-semibold uppercase tracking-wider text-teal">Submitted by {latestCorrective.performedByName ?? issue.assignedToName ?? 'the assignee'} · {formatDateTime(latestCorrective.createdAt)}</div>
          <p className="mt-2 text-sm text-ink-100 whitespace-pre-line">{latestCorrective.content}</p>
          <p className="mt-2 text-xs text-ink-500">Completion photos and documents are in Evidence below ({evidenceCount}).</p>
        </div>
      )}
      <p className="text-sm text-ink-300">You opened this issue, so you decide. Accept the work to mark it RESOLVED, or reopen it and say what is still wrong.</p>
      {rejecting && (
        <textarea className="field-input min-h-[80px]" aria-label="Reason for reopening" placeholder="Why is the corrective action not accepted? (required)" value={verifyComment} onChange={(e) => setVerifyComment(e.target.value)} />
      )}
      <div className="flex flex-col sm:flex-row gap-2">
        {!rejecting && (
          <AnimatedButton animation={aCheckCircle} onClick={() => verifyMutation.mutate('resolve')} disabled={verifyMutation.isPending} className="btn-primary w-full sm:w-auto">
            {verifyMutation.isPending ? 'Saving…' : 'RESOLVED'}
          </AnimatedButton>
        )}
        {rejecting ? (
          <>
            <AnimatedButton animation={aReopen} onClick={() => verifyMutation.mutate('reopen')} disabled={verifyComment.trim().length < 5 || verifyMutation.isPending} className="btn-danger w-full sm:w-auto">Reopen with this reason</AnimatedButton>
            <button onClick={() => { setRejecting(false); setVerifyComment(''); }} className="btn-ghost">Cancel</button>
          </>
        ) : (
          <AnimatedButton animation={aReopen} onClick={() => setRejecting(true)} className="btn-secondary w-full sm:w-auto">Reopen</AnimatedButton>
        )}
      </div>
      {verifyMutation.isError && <p className="field-error">{apiErrorMessage(verifyMutation.error)}</p>}
    </section>
  );
}
