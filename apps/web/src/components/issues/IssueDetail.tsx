import { confirmDialog } from '../../store/confirm.store';
import type { IssueStatus } from '@engineeringos/types';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getIssue, closeIssue, deleteIssue, getActivities, addComment, addEvidenceCapture,
  forwardIssue, submitCorrectiveAction, verifyIssue, uploadIssueAttachment, downloadIssuePdf, downloadIssueXls,
  scheduleIssueReminder, listPendingIssueReminders, cancelIssueReminder, getIssueEvidence,
  type IssueDetailItem,
} from '../../lib/issues.api';
import { listCaptures } from '../../lib/captures.api';
import { CaptureGrid } from '../CaptureGrid';
import { EmailComposerModal } from '../EmailComposerModal';
import { EmailHistoryList } from '../EmailHistoryList';
import { InlineRiskAssessment } from '../RiskIntelligenceSection';
import { getAssignableMembers } from '../../lib/projects.api';
import {
  STATUS_LABELS, PRIORITY_LABELS,
  ISSUE_TYPE_LABELS, ISSUE_STATUS_FLOW, DISCIPLINE_LABELS, CATEGORY_LABELS,
  getDeadlineTimer, TIMER_BADGE_CLASS, formatDeadline, formatDateTime, activityActor,
} from '../../lib/issue-constants';
import { ISSUE_STATUS_TONE, ISSUE_PRIORITY_TONE } from '../../lib/status-tone';
import { StatusBadge } from '../ui/Badge';
import { apiErrorMessage } from '../../lib/api';
import { Collapsible } from '../ui/Collapsible';
import { AnimatedButton, WithAnimatedIcon } from '../ui/AnimatedIcon';
import aEdit from 'react-useanimations/lib/edit';
import aMail from 'react-useanimations/lib/mail';
import aSend from 'react-useanimations/lib/send';
import aBell from 'react-useanimations/lib/notification4';
import aZap from 'react-useanimations/lib/zap';
import aDownload from 'react-useanimations/lib/download';
import aNext from 'react-useanimations/lib/arrowRightCircle';
import aReopen from 'react-useanimations/lib/rotateCcw';
import aCheckCircle from 'react-useanimations/lib/checkCircle';
import aTrash from 'react-useanimations/lib/trash2';
import aCamera from 'react-useanimations/lib/camera';
import aClock from 'react-useanimations/lib/clock';
import aPaperclip from 'react-useanimations/lib/paperclip';
import { SaveButton } from '../workspace/SaveButton';
import { Menu, type MenuSection } from '../ui/Menu';
import { TakePhotoButton } from '../ui/TakePhotoButton';

export function IssueDetail({
  projectId,
  issueId,
  onBack,
  onEdit,
}: {
  projectId: string;
  issueId: string;
  onBack: () => void;
  onEdit: (issue: IssueDetailItem) => void;
}) {
  const queryClient = useQueryClient();

  const [comment, setComment] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [composeEmailOpen, setComposeEmailOpen] = useState(false);
  const [forwardOpen, setForwardOpen] = useState(false);
  const [forwardTo, setForwardTo] = useState('');
  const [forwardComment, setForwardComment] = useState('');
  const [actionText, setActionText] = useState('');
  const [actionNote, setActionNote] = useState('');
  const [verifyComment, setVerifyComment] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [memberFilter, setMemberFilter] = useState('');
  const [closureOpen, setClosureOpen] = useState(false);
  const [attachComment, setAttachComment] = useState('');
  const [downloading, setDownloading] = useState<'pdf' | 'xls' | null>(null);
  const [downloadError, setDownloadError] = useState('');
  const [reminderOpen, setReminderOpen] = useState(false);
  const [reminderWhen, setReminderWhen] = useState('');
  const [reminderMessage, setReminderMessage] = useState('');
  const navigate = useNavigate();

  const issueQuery = useQuery({
    queryKey: ['issue', projectId, issueId],
    queryFn: () => getIssue(projectId, issueId),
  });

  const activitiesQuery = useQuery({
    queryKey: ['issue-activities', projectId, issueId],
    queryFn: () => getActivities(projectId, issueId),
  });

  const membersQuery = useQuery({
    queryKey: ['members', projectId, 'assignable'],
    queryFn: () => getAssignableMembers(projectId),
  });

  const pendingRemindersQuery = useQuery({
    queryKey: ['issue-scheduled-reminders', projectId, issueId],
    queryFn: () => listPendingIssueReminders(projectId, issueId),
  });

  // Photos/videos from the pin this issue was raised from, if any; same
  // captures.location_id relationship PinPanel.tsx's own "History" grid
  // reads, so the two stay in sync automatically (adding a photo from
  // either side shows up in both). Distinct from the "Evidence photos"
  // section below (issue_captures, manually attached, unrelated pin or not).
  const pinCapturesQuery = useQuery({
    queryKey: ['captures', projectId, 'pin', issueQuery.data?.locationId],
    queryFn: () => listCaptures(projectId, { locationId: issueQuery.data!.locationId, perPage: 50 }),
    enabled: Boolean(issueQuery.data?.locationId),
  });

  // F5: drives the Close button's client-side gating below; the backend
  // is the real enforcement point (close()/forceStatus()/bulkClose() all
  // reject with no evidence regardless of what this query returns).
  const evidenceQuery = useQuery({
    queryKey: ['issue-evidence', projectId, issueId],
    queryFn: () => getIssueEvidence(projectId, issueId),
  });

  function invalidateAll() {
    queryClient.invalidateQueries({ queryKey: ['issue', projectId, issueId] });
    queryClient.invalidateQueries({ queryKey: ['issue-activities', projectId, issueId] });
    queryClient.invalidateQueries({ queryKey: ['issues', projectId] });
    queryClient.invalidateQueries({ queryKey: ['issue-summary', projectId] });
    queryClient.invalidateQueries({ queryKey: ['issue-evidence', projectId, issueId] });
  }

  // Statuses are automatic; these two are the only status-moving actions a person takes.
  const submitMutation = useMutation({
    mutationFn: () => submitCorrectiveAction(projectId, issueId, { action: actionText.trim(), comment: actionNote.trim() || undefined }),
    onSuccess: () => { setActionText(''); setActionNote(''); invalidateAll(); },
  });

  const verifyMutation = useMutation({
    mutationFn: (decision: 'resolve' | 'reopen') => verifyIssue(projectId, issueId, { decision, comment: verifyComment.trim() || undefined }),
    onSuccess: () => { setVerifyComment(''); setRejecting(false); invalidateAll(); },
  });

  // F5: closing an issue now requires (a) at least one evidence capture
  // attached and (b) a permitted-approver role (company admin or
  // engineering manager): "the creator can always close their own work"
  // is gone, enforced server-side by IssuesService.close().
  const closeMutation = useMutation({
    mutationFn: () => closeIssue(projectId, issueId),
    onSuccess: invalidateAll,
  });

  const commentMutation = useMutation({
    mutationFn: () => addComment(projectId, issueId, comment.trim()),
    onSuccess: () => {
      setComment('');
      queryClient.invalidateQueries({ queryKey: ['issue-activities', projectId, issueId] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteIssue(projectId, issueId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['issues', projectId] });
      queryClient.invalidateQueries({ queryKey: ['issue-summary', projectId] });
      onBack();
    },
  });

  const forwardMutation = useMutation({
    mutationFn: () => forwardIssue(projectId, issueId, { toUserId: forwardTo, comment: forwardComment || undefined }),
    onSuccess: () => {
      setForwardOpen(false);
      setForwardTo('');
      setForwardComment('');
      invalidateAll();
    },
  });

  const attachMutation = useMutation({
    mutationFn: (file: File) => uploadIssueAttachment(projectId, issueId, file, attachComment || undefined),
    onSuccess: () => {
      setAttachComment('');
      queryClient.invalidateQueries({ queryKey: ['issue-activities', projectId, issueId] });
    },
  });

  const scheduleReminderMutation = useMutation({
    mutationFn: () => scheduleIssueReminder(projectId, issueId, { scheduledFor: new Date(reminderWhen).toISOString(), message: reminderMessage.trim() }),
    onSuccess: () => {
      setReminderOpen(false);
      setReminderWhen('');
      setReminderMessage('');
      queryClient.invalidateQueries({ queryKey: ['issue-scheduled-reminders', projectId, issueId] });
    },
  });

  const cancelReminderMutation = useMutation({
    mutationFn: (reminderId: string) => cancelIssueReminder(projectId, issueId, reminderId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['issue-scheduled-reminders', projectId, issueId] }),
  });

  const issue = issueQuery.data;

  if (issueQuery.isLoading) return <div className="p-6 text-sm text-ink-500">Loading…</div>;
  // A link to an issue that was deleted, or that this person can no longer
  // see, explains itself and offers a way back (user test 19 Dec 2026).
  if (!issue) return (
    <div className="px-6 pt-6 pb-10 space-y-4">
      <button onClick={onBack} className="flex items-center gap-2 text-xs text-ink-500 hover:text-ink-100 transition-colors">
        <BackIcon /> Back to issues
      </button>
      <div className="panel p-6 space-y-2" role="alert">
        <h1 className="text-base font-semibold text-ink-100">This issue isn't available</h1>
        <p className="text-sm text-ink-300">It may have been deleted, or it belongs to a project you are no longer a member of.</p>
      </div>
    </div>
  );

  const timer = getDeadlineTimer(issue.deadline, issue.status);
  const currentStepIdx = ISSUE_STATUS_FLOW.indexOf(issue.status);

  // Mirrors the backend's own authorization exactly (IssuesService.close()/
  // forward()). F5: closing requires a permitted-approver role (the old
  // "creator can always close their own issue" bypass is gone) AND at
  // least one evidence capture attached; isManager alone decided this
  // before; now hasEvidence gates it too.
  const hasEvidence = (evidenceQuery.data?.length ?? 0) > 0;
  // The server decides what this viewer may do (the same rules it enforces on each endpoint); the screen only
  // shows what will actually work.
  const va = issue.viewerActions;
  const canForward = Boolean(va?.canForward);
  const canSubmit = Boolean(va?.canSubmit);
  const canVerify = Boolean(va?.canVerify);
  const members = membersQuery.data ?? [];

  async function handleDownloadPdf() {
    if (!issue) return;
    setDownloadError('');
    setDownloading('pdf');
    try {
      await downloadIssuePdf(projectId, issueId, `${issue.issueNumber ?? issue.id}.pdf`);
    } catch (err) {
      setDownloadError(apiErrorMessage(err));
    } finally {
      setDownloading(null);
    }
  }

  async function handleDownloadXls() {
    if (!issue) return;
    setDownloadError('');
    setDownloading('xls');
    try {
      await downloadIssueXls(projectId, issueId, `${issue.issueNumber ?? issue.id}.xlsx`);
    } catch (err) {
      setDownloadError(apiErrorMessage(err));
    } finally {
      setDownloading(null);
    }
  }

  // The one obvious next step, worded for who is looking. Shown as a full-width banner under the header.
  const where = [issue.buildingName, issue.levelName, issue.locationName].filter(Boolean).join(' · ');
  const finished = ['resolved', 'closed', 'void'].includes(issue.status);
  // Verified (resolved) or signed off (closed): the record is read-only, so
  // the screen offers no edit, delete, comment or file controls (user test
  // 19 Dec 2026: the banner said read-only while all of them were live).
  // The server refuses them too. A resolved issue can still take evidence
  // from the manager who closes it, since closing needs a photo.
  const readOnly = issue.status === 'resolved' || issue.status === 'closed';
  const canAttachEvidence = issue.status === 'closed' ? false : issue.status === 'resolved' ? Boolean(va?.canClose) : true;
  const creatorName = issue.createdByName ?? 'the creator';
  const memberLabel = (m: { firstName?: string | null; lastName?: string | null; email?: string }) =>
    [m.firstName, m.lastName].filter(Boolean).join(' ') || m.email || 'Someone';
  const nameById = (id?: string) => {
    if (!id) return '—';
    const m = members.find((x) => x.userId === id);
    return m ? memberLabel(m) : id === issue.assignedTo ? (issue.assignedToName ?? 'Someone') : id === issue.createdBy ? creatorName : 'Someone';
  };
  const banner: { tone: 'teal' | 'amber' | 'red' | 'green' | 'slate'; eyebrow: string; text: string; action?: string; run?: () => void } | null =
    canVerify
      ? { tone: 'amber', eyebrow: 'Verification required: you opened this issue', text: `Review ${issue.assignedToName ?? 'the assignee'}'s work, then mark it RESOLVED or reopen it with a reason.`, action: 'Review below', run: () => document.getElementById('verification-card')?.scrollIntoView({ behavior: 'smooth' }) }
      : issue.status === 'reopened' && va?.isAssignee
        ? { tone: 'red', eyebrow: `Reopened by ${creatorName}`, text: 'The work was not accepted. Read the reason in the history, fix it and submit the corrective action again.', action: 'Submit corrective action', run: () => document.getElementById('corrective-card')?.scrollIntoView({ behavior: 'smooth' }) }
        : canSubmit && va?.isAssignee
          ? { tone: 'teal', eyebrow: 'Next action: assigned to you', text: 'This is yours. Fix it, then submit the corrective action.', action: 'Submit corrective action', run: () => document.getElementById('corrective-card')?.scrollIntoView({ behavior: 'smooth' }) }
          : issue.status === 'pending_verification'
            ? { tone: 'slate', eyebrow: 'Waiting', text: `Waiting for ${creatorName} to verify the corrective action. No action required from you.` }
            : issue.status === 'resolved' || issue.status === 'closed'
              ? { tone: 'green', eyebrow: 'Completed', text: issue.status === 'resolved'
                  ? `Verified and resolved by ${creatorName}. This record is read-only${va?.canClose ? '; you can still attach evidence and close it.' : '.'}`
                  : 'This issue is closed. This record is read-only.' }
              : !issue.assignedTo && !finished
                ? { tone: 'amber', eyebrow: 'No owner yet', text: 'Nobody is assigned. Forward it to someone so the work has an owner.', action: canForward ? 'Forward' : undefined, run: () => setForwardOpen(true) }
                : { tone: 'slate', eyebrow: 'In progress', text: `With ${issue.assignedToName ?? 'the assignee'}. No action required from you.` };
  const bannerClass = {
    teal: 'bg-signal/10 border-signal/50', amber: 'bg-warn/10 border-warn/50', red: 'bg-danger/10 border-danger/50',
    green: 'bg-ok/10 border-ok/50', slate: 'bg-ink-100/[0.04] border-ink-100/15',
  }[banner?.tone ?? 'slate'];
  const showCreatorOnly = !va?.isCreator && !finished && issue.status !== 'void';

  // Progress, as a vertical list: used in the side rail on desktop.
  const stepperVertical = ISSUE_STATUS_FLOW.includes(issue.status) ? (
    <section className="panel p-6" aria-label="Lifecycle progress">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-300">Progress</h2>
        <span className="text-xs text-ink-500">Automatic</span>
      </div>
      <ol className="space-y-4">
        {ISSUE_STATUS_FLOW.filter((x) => x !== 'closed').map((st) => {
          const idx = ISSUE_STATUS_FLOW.indexOf(st);
          const state = idx < currentStepIdx ? 'done' : idx === currentStepIdx ? 'now' : 'next';
          return (
            <li key={st} className="flex items-center gap-4" aria-current={state === 'now' ? 'step' : undefined}>
              <span className={`h-3 w-3 rounded-full shrink-0 ${state === 'done' ? 'bg-ok' : state === 'now' ? (issue.status === 'pending_verification' ? 'bg-warn' : 'bg-signal') : 'bg-ink-100/15'}`} />
              <span className={`text-sm ${state === 'now' ? 'text-ink-100 font-semibold' : state === 'done' ? 'text-ink-300' : 'text-ink-500'}`}>{STATUS_LABELS[st]}</span>
            </li>
          );
        })}
      </ol>
      {issue.status === 'reopened' && <p className="mt-4 text-xs text-danger">Reopened: it goes back to the assignee.</p>}
    </section>
  ) : null;

  // The latest submission and the latest rejection, shown where the people who need them will look.
  const byNewest = [...(activitiesQuery.data ?? [])].sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt)));
  const latestCorrective = byNewest.find((a) => a.activityType === 'corrective_action');
  const latestRejection = byNewest.find((a) => a.activityType === 'verification_rejected');
  const latestVerified = byNewest.find((a) => a.activityType === 'verified_resolved');

  // C. Assignment and accountability. Forward is a visible button here and in the header.
  const assignmentHistory = (activitiesQuery.data ?? []).filter((a) => ['assigned', 'forward', 'first_opened'].includes(a.activityType));
  // Only the earliest opening is "the first time"; a later one follows a reopen.
  const firstOpenedId = [...assignmentHistory].filter((a) => a.activityType === 'first_opened')
    .sort((x, y) => String(x.createdAt).localeCompare(String(y.createdAt)))[0]?.id;
  const assignmentCard = (
    <section className="panel p-6 space-y-4" aria-label="Assignment and accountability">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-300">Who is responsible</h2>
        {canForward && <button onClick={() => { setReminderOpen(false); setForwardOpen(true); }} className="btn-secondary !min-h-[44px]">Forward / Reassign</button>}
      </div>
      <div className="rounded-xl bg-ink-100/[0.03] border border-ink-100/10 p-4">
        <div className="text-eyebrow text-ink-500">Current responsible person</div>
        <div className="text-sm font-semibold text-ink-100">{issue.assignedToName ?? 'Not assigned'}</div>
      </div>
      <div className="rounded-xl bg-ink-100/[0.03] border border-ink-100/10 p-4">
        <div className="text-eyebrow text-ink-500">Creator (sole verifier, cannot be transferred)</div>
        <div className="text-sm font-semibold text-ink-100">{creatorName}</div>
      </div>
      {assignmentHistory.length > 0 && (
        <div>
          <div className="text-eyebrow text-ink-500 mb-2">Assignment history</div>
          <ul className="space-y-2 text-xs text-ink-300">
            {assignmentHistory.map((a) => (
              <li key={a.id}>
                <span className="text-ink-500">{formatDateTime(a.createdAt)}</span>{' '}
                {a.activityType === 'forward'
                  ? <>{a.performedByName ?? 'Someone'} forwarded it from {nameById(a.fromValue)} to <b className="text-ink-100">{nameById(a.toValue)}</b>{a.content ? `: ${a.content}` : ''}</>
                  : a.activityType === 'assigned'
                    ? <>{a.performedByName ?? 'Someone'} assigned it to <b className="text-ink-100">{nameById(a.toValue)}</b></>
                    : <>{a.performedByName ?? 'The assignee'} {a.id === firstOpenedId ? 'opened it for the first time' : 'opened it again after it was reopened'}</>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );

  const moreSections: MenuSection[] = [
    {
      heading: 'Issue',
      items: [
        ...(readOnly ? [] : [{ label: 'Edit', anim: aEdit, onSelect: () => onEdit(issue) }]),
        { label: 'Email', anim: aMail, onSelect: () => setComposeEmailOpen(true) },
        ...(canForward ? [{ label: 'Forward to…', anim: aSend, onSelect: () => { setReminderOpen(false); setForwardOpen(true); } }] : []),
        ...(readOnly ? [] : [{ label: 'Schedule reminder…', anim: aBell, onSelect: () => { setForwardOpen(false); setReminderOpen(true); } }]),
        { label: 'Ask AI about this', anim: aZap, onSelect: () => navigate(`/projects/${projectId}/assistant?resourceType=issue&resourceId=${issue.id}`) },
      ],
    },
    {
      heading: 'Download',
      items: [
        { label: downloading === 'pdf' ? 'Preparing PDF…' : 'PDF report', anim: aDownload, onSelect: handleDownloadPdf, disabled: downloading === 'pdf' },
        { label: downloading === 'xls' ? 'Preparing Excel…' : 'Excel (XLS)', anim: aDownload, onSelect: handleDownloadXls, disabled: downloading === 'xls' },
      ],
    },
  ];

  return (
    <div className="px-6 pt-6 pb-10 space-y-6">
      <button onClick={onBack} className="flex items-center gap-2 text-xs text-ink-500 hover:text-ink-100 transition-colors">
        <BackIcon /> Back to issues
      </button>

      {/* Header: what the issue is and where, then the next step. */}
      <header className="space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-mono text-ink-300">{issue.issueNumber ?? issue.id}</span>
              <StatusBadge tone={ISSUE_PRIORITY_TONE[issue.priority]} label={PRIORITY_LABELS[issue.priority]} />
              <StatusBadge tone={ISSUE_STATUS_TONE[issue.status]} label={STATUS_LABELS[issue.status]} />
              <span className={`badge ${TIMER_BADGE_CLASS[timer.state]}`} title={`Due ${formatDeadline(issue.deadline)}`}>{timer.label}</span>
              {issue.status === 'reopened' && <span className="badge bg-danger/15 text-danger">Reopened, outside the normal flow</span>}
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-ink-100 break-words">{issue.title}</h1>
            <div className="flex flex-wrap items-center gap-2 text-sm text-ink-300">
              {where && <span className="flex items-center gap-2"><PinIcon />{where}</span>}
              {issue.discipline && DISCIPLINE_LABELS[issue.discipline] && <><span className="text-ink-500" aria-hidden="true">·</span><span>{DISCIPLINE_LABELS[issue.discipline]}</span></>}
              {issue.category && <><span className="text-ink-500" aria-hidden="true">·</span><span>{CATEGORY_LABELS[issue.category]}</span></>}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canForward && (
              <AnimatedButton animation={aSend} onClick={() => { setReminderOpen(false); setForwardOpen(true); }} className="btn-primary">Forward / Reassign</AnimatedButton>
            )}
            {canSubmit && (
              <AnimatedButton animation={aCheckCircle} onClick={() => document.getElementById('corrective-card')?.scrollIntoView({ behavior: 'smooth' })} className="btn-secondary">Submit corrective action</AnimatedButton>
            )}
            <SaveButton itemType="issue" itemId={issue.id} />
            {!readOnly && (
              <AnimatedButton
                animation={aTrash}
                interaction="hover"
                onClick={async () => { if (await confirmDialog('Delete this issue? This cannot be undone.')) deleteMutation.mutate(); }}
                disabled={deleteMutation.isPending}
                className="btn-secondary !text-danger"
              >
                {deleteMutation.isPending ? 'Deleting…' : 'Delete'}
              </AnimatedButton>
            )}
            <Menu
              label="More actions"
              buttonClassName="btn-secondary !w-9 !px-0"
              buttonContent={<DotsIcon />}
              sections={moreSections}
            />
          </div>
        </div>
        {deleteMutation.isError && <p className="field-error">{apiErrorMessage(deleteMutation.error)}</p>}

        {/* Where the issue is in its workflow. */}
        {ISSUE_STATUS_FLOW.includes(issue.status) && (
          <ol aria-label="Workflow progress" className="flex items-start gap-2 lg:hidden">
            {ISSUE_STATUS_FLOW.map((s, i) => (
              <li key={s} className="flex-1 min-w-0" aria-current={i === currentStepIdx ? 'step' : undefined}>
                <span className={`block h-1.5 rounded-full ${i < currentStepIdx ? 'bg-ok' : i === currentStepIdx ? 'bg-signal' : 'bg-ink-100/10'}`} />
                <span className={`mt-2 block text-eyebrow truncate ${i === currentStepIdx ? 'text-ink-100 font-semibold' : 'text-ink-500'}`}>{STATUS_LABELS[s]}</span>
              </li>
            ))}
          </ol>
        )}

        {closeMutation.isError && <p className="field-error">{apiErrorMessage(closeMutation.error)}</p>}
        {downloadError && <p className="field-error">{downloadError}</p>}
      </header>

      {banner && (
        <section className={`rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${bannerClass}`} aria-live="polite">
          <div className="min-w-0">
            <div className="text-eyebrow font-semibold uppercase tracking-wider text-ink-300">{banner.eyebrow}</div>
            <div className="text-sm sm:text-base font-semibold text-ink-100 mt-2">{banner.text}</div>
            {showCreatorOnly && !va?.canVerify && issue.status !== 'reopened' && <div className="text-xs text-ink-300 mt-2">Only {creatorName} can mark this resolved.</div>}
          </div>
          {banner.action && banner.run && <AnimatedButton animation={aNext} onClick={banner.run} className="btn-primary shrink-0">{banner.action}</AnimatedButton>}
        </section>
      )}

      {/* Forward / reminder forms open here, from the menus. */}
      {canForward && forwardOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="forward-title">
          <div className="w-full max-w-lg bg-base-800 border border-ink-100/15 rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[90vh]">
            <div className="px-6 py-4 border-b border-ink-100/10 flex items-center justify-between">
              <h2 id="forward-title" className="text-base font-semibold text-ink-100">Forward / Reassign {issue.issueNumber ?? ''}</h2>
              <button onClick={() => setForwardOpen(false)} className="btn-ghost" aria-label="Close">Close</button>
            </div>
            <div className="p-6 space-y-4 overflow-y-auto">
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
                        className={`w-full min-h-[44px] px-4 rounded-xl border text-left text-sm flex items-center justify-between ${forwardTo === m.userId ? 'border-signal bg-signal/10 text-ink-100' : 'border-ink-100/10 text-ink-300 hover:border-ink-100/25'}`}>
                        <span className="truncate">{memberLabel(m)}</span>
                        <span className={`h-4 w-4 rounded-full border-2 shrink-0 ${forwardTo === m.userId ? 'border-signal bg-signal' : 'border-ink-500'}`} />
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
              <button onClick={() => setForwardOpen(false)} className="btn-secondary">Cancel</button>
              <AnimatedButton animation={aSend} onClick={() => forwardMutation.mutate()} disabled={!forwardTo || forwardMutation.isPending} className="btn-primary">
                {forwardMutation.isPending ? 'Forwarding…' : 'Confirm forward'}
              </AnimatedButton>
            </div>
          </div>
        </div>
      )}

      {reminderOpen && (
        <section className="panel p-6 space-y-4">
          <div className="flex items-center justify-between"><h2 className="text-base font-semibold">Schedule a reminder</h2><button onClick={() => setReminderOpen(false)} className="btn-ghost">Cancel</button></div>
          {!issue.assignedTo ? (
            <p className="text-sm text-ink-500">This issue has no assignee yet. Assign it to someone before scheduling a reminder.</p>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input type="datetime-local" className="field-input" aria-label="Remind at" value={reminderWhen} onChange={(e) => setReminderWhen(e.target.value)} />
                <input className="field-input" placeholder={`Message for ${issue.assignedToName ?? 'the assignee'}…`} value={reminderMessage} onChange={(e) => setReminderMessage(e.target.value)} />
              </div>
              <AnimatedButton
                animation={aClock}
                onClick={() => scheduleReminderMutation.mutate()}
                disabled={!reminderWhen || !reminderMessage.trim() || scheduleReminderMutation.isPending}
                className="btn-primary"
              >
                {scheduleReminderMutation.isPending ? 'Scheduling…' : 'Schedule reminder'}
              </AnimatedButton>
              {scheduleReminderMutation.isError && <p className="field-error">{apiErrorMessage(scheduleReminderMutation.error)}</p>}
            </>
          )}
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        <div className="lg:col-span-2 space-y-6 min-w-0">
      {/* D. Corrective action and closure. Only the person it is assigned to (or an authorised engineer) sees the form. */}
      {canSubmit && (
        <section id="corrective-card" className="panel p-6 space-y-4">
          <h2 className="text-base font-semibold text-ink-100">Corrective action</h2>
          {issue.status === 'reopened' && latestRejection && (
            <div className="rounded-xl border border-danger/50 bg-danger/10 p-4">
              <div className="flex items-center justify-between gap-2 text-eyebrow font-semibold uppercase tracking-wider text-danger">
                <span>Rejected by {latestRejection.performedByName ?? creatorName}</span>
                <span className="font-normal normal-case text-ink-300">{formatDateTime(latestRejection.createdAt)}</span>
              </div>
              <p className="mt-2 text-sm font-medium text-ink-100 whitespace-pre-line">{latestRejection.content}</p>
            </div>
          )}
          <p className="text-sm text-ink-300">Describe what was done to fix this. Attach completion photos under Evidence below, then submit. {issue.createdByName ?? 'The creator'} will verify it.</p>
          <textarea className="field-input min-h-[96px]" aria-label="Corrective action taken" placeholder="What was done to fix this issue?" value={actionText} onChange={(e) => setActionText(e.target.value)} />
          <input className="field-input" aria-label="Additional comment" placeholder="Optional comment…" value={actionNote} onChange={(e) => setActionNote(e.target.value)} />
          <AnimatedButton animation={aCheckCircle} onClick={() => submitMutation.mutate()} disabled={actionText.trim().length < 5 || submitMutation.isPending} className="btn-primary w-full sm:w-auto">
            {submitMutation.isPending ? 'Submitting…' : 'Submit for verification'}
          </AnimatedButton>
          {submitMutation.isError && <p className="field-error">{apiErrorMessage(submitMutation.error)}</p>}
        </section>
      )}

      {/* Read-only record of the closure loop, for everyone who has nothing to do. */}
      {!canSubmit && !canVerify && latestCorrective && (
        <section className="panel p-6 space-y-4" aria-label="Corrective action record">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-base font-semibold text-ink-100">Corrective action record</h2>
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
      )}

      {/* Verification: strictly the person who opened the issue. */}
      {canVerify && (
        <section id="verification-card" className="panel p-6 space-y-4 border-ok/30">
          <h2 className="text-base font-semibold text-ink-100">Verify the corrective action</h2>
          {latestCorrective && (
            <div className="rounded-xl bg-ink-100/[0.03] border border-ink-100/10 p-4">
              <div className="text-eyebrow font-semibold uppercase tracking-wider text-teal">Submitted by {latestCorrective.performedByName ?? issue.assignedToName ?? 'the assignee'} · {formatDateTime(latestCorrective.createdAt)}</div>
              <p className="mt-2 text-sm text-ink-100 whitespace-pre-line">{latestCorrective.content}</p>
              <p className="mt-2 text-xs text-ink-500">Completion photos and documents are in Evidence below ({evidenceQuery.data?.length ?? 0}).</p>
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
      )}

          {va?.canClose && !finished && (
            <section className="panel p-4 space-y-4">
              <button type="button" onClick={() => setClosureOpen((v) => !v)} aria-expanded={closureOpen} className="min-h-[44px] text-sm font-medium text-ink-300 hover:text-ink-100 flex items-center gap-2">
                Secondary action: operational closure <ChevronIcon className={`w-4 h-4 transition-transform ${closureOpen ? 'rotate-180' : ''}`} />
              </button>
              {closureOpen && (
                <div className="space-y-4">
                  <p className="text-xs text-ink-300">For engineering roles when site conditions need the issue closed administratively. It needs at least one evidence photo, and it is recorded in the history. It does not replace {creatorName}'s verification.</p>
                  <AnimatedButton animation={aCheckCircle} onClick={() => closeMutation.mutate()} disabled={!hasEvidence || closeMutation.isPending} className="btn-secondary">
                    {closeMutation.isPending ? 'Closing…' : hasEvidence ? 'Close issue' : 'Attach an evidence photo first'}
                  </AnimatedButton>
                </div>
              )}
            </section>
          )}

          <div className="lg:hidden">{assignmentCard}</div>

          <section className="panel p-6">
            <h2 className="text-base font-semibold text-ink-100 mb-2">What's wrong</h2>
            <p className="text-sm text-ink-300 whitespace-pre-line max-w-none">{issue.description || 'No description was given.'}</p>
          </section>

      {/* Evidence: F5: at least one evidence capture is required before
              this issue can be closed (enforced server-side; hasEvidence
              above just mirrors it for the Close action's state). */}
          <section className="panel p-6 space-y-4">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-base font-semibold text-ink-100">
                Evidence <span className="ml-2 text-xs font-normal text-ink-500">{evidenceQuery.data?.length ?? 0}</span>
              </h2>
              {canAttachEvidence && (pickerOpen ? (
                <button onClick={() => setPickerOpen(false)} className="btn-secondary">Cancel</button>
              ) : (
                <AnimatedButton animation={aCamera} onClick={() => setPickerOpen(true)} className="btn-secondary">Attach a capture</AnimatedButton>
              ))}
            </div>
            {!evidenceQuery.isLoading && (evidenceQuery.data?.length ?? 0) === 0 && (
              <p className="text-xs text-ink-500">No evidence attached yet. Required before this issue can be closed.</p>
            )}
            {(evidenceQuery.data?.length ?? 0) > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {evidenceQuery.data!.map((e) => (
                  <div key={e.id} className="space-y-2">
                    {e.thumbnailUrl
                      ? <img src={e.thumbnailUrl} alt="" loading="lazy" className="w-full aspect-[4/3] object-cover rounded-xl border border-ink-100/10" />
                      : <div className="w-full aspect-[4/3] rounded-xl bg-base-700 border border-ink-100/10" />}
                    <div className="text-xs text-ink-500 truncate">{e.title ?? e.addedByName}</div>
                  </div>
                ))}
              </div>
            )}
            {pickerOpen && canAttachEvidence && <EvidencePicker projectId={projectId} issueId={issueId} onDone={() => setPickerOpen(false)} />}

            {/* Photos from the pin this issue was raised from; distinct from
                the evidence above (issue_captures, manually attached). */}
            {issue.locationId && (pinCapturesQuery.data?.data.length ?? 0) > 0 && (
              <div className="pt-4 border-t border-ink-100/10">
                <div className="field-label">Photos from the pin ({pinCapturesQuery.data!.data.length})</div>
                <CaptureGrid projectId={projectId} captures={pinCapturesQuery.data!.data} />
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

          <Collapsible title="Activity & comments" count={activitiesQuery.data?.length ?? 0}>
            <div className="space-y-2 mb-4">
              {(activitiesQuery.data ?? []).map((a) => (
                <div key={a.id} className="rounded-xl bg-ink-100/[0.03] border border-ink-100/10 p-4 text-sm">
                  <div className="flex items-center gap-2 text-xs text-ink-500 mb-2">
                    <span className="font-medium text-ink-300">{activityActor(a.activityType, a.performedByName)}</span>
                    <span>{activityLabel(a.activityType, a.fromValue, a.toValue)}</span>
                    <span className="ml-auto">{formatDateTime(a.createdAt)}</span>
                  </div>
                  {a.content && <p className="text-ink-100">{a.content}</p>}
                  {a.attachmentName && (
                    a.attachmentReadUrl ? (
                      <a href={a.attachmentReadUrl} target="_blank" rel="noreferrer" className="mt-2 flex items-center gap-2 text-xs text-blueprint hover:text-blueprint-hover bg-base-700/40 rounded px-2 py-2 w-fit">
                        <PaperclipIcon />
                        <span className="underline">{a.attachmentName}</span>
                        {a.attachmentSizeBytes != null && (
                          // BIGINT columns come back as strings over the wire (node-postgres avoids
                          // precision loss on values outside the JS safe-integer range for BIGINT);
                          // coerce rather than trust the declared `number` type.
                          <span className="text-ink-500">({formatBytes(Number(a.attachmentSizeBytes))})</span>
                        )}
                      </a>
                    ) : (
                      // Defensive fallback: attachmentReadUrl absent: render name+size as plain,
                      // non-clickable text instead of a dead link.
                      <div className="mt-2 flex items-center gap-2 text-xs text-ink-300 bg-base-700/40 rounded px-2 py-2 w-fit">
                        <PaperclipIcon />
                        <span>{a.attachmentName}</span>
                        {a.attachmentSizeBytes != null && <span className="text-ink-500">({formatBytes(Number(a.attachmentSizeBytes))})</span>}
                      </div>
                    )
                  )}
                </div>
              ))}
              {activitiesQuery.data?.length === 0 && <p className="text-sm text-ink-500">No activity yet.</p>}
            </div>
            {readOnly ? (
              <p className="text-xs text-ink-500">This issue is finished, so its history no longer takes comments or files.</p>
            ) : (
              <>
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
              </>
            )}
            {attachMutation.isError && <p className="field-error">{apiErrorMessage(attachMutation.error)}</p>}
          </Collapsible>

          {/* Email history: Phase 3G */}
          <Collapsible title="Email history">
            <EmailHistoryList projectId={projectId} relatedRecordType="issue" relatedRecordId={issueId} />
          </Collapsible>
        </div>

        <aside className="space-y-6 min-w-0">
          <section className="panel p-6">
            <h2 className="text-base font-semibold text-ink-100 mb-2">Details</h2>
            <dl className="divide-y divide-ink-100/10">
              <DetailRow label="Assignee" value={issue.assignedToName ?? <span className="text-ink-500 font-normal">Not assigned</span>} />
              <DetailRow label="Due" value={<span className={timer.state === 'overdue' ? 'text-danger' : undefined}>{formatDeadline(issue.deadline)}</span>} />
              <DetailRow label="Type" value={ISSUE_TYPE_LABELS[issue.issueType]} />
              {issue.category && <DetailRow label="Category" value={CATEGORY_LABELS[issue.category]} />}
              <DetailRow
                label="Location"
                value={
                  issue.drawingId && issue.locationId ? (
                    <Link to={`/projects/${projectId}/drawings?drawingId=${issue.drawingId}&pinId=${issue.locationId}`} className="text-blueprint hover:text-blueprint-hover">
                      {issue.locationName ?? issue.buildingName ?? 'View pin'}: view on floor plan
                    </Link>
                  ) : (
                    issue.locationName ?? issue.buildingName ?? '—'
                  )
                }
              />
              {issue.elementName && (
                <DetailRow
                  label="BIM element"
                  value={
                    issue.elementModelId && issue.elementGuid ? (
                      <Link to={viewIn3dUrl(projectId, issue)} className="text-blueprint hover:text-blueprint-hover">{issue.elementName}: view in 3D</Link>
                    ) : (
                      issue.elementName
                    )
                  }
                />
              )}
              {!issue.elementName && issue.modelId && hasCameraState(issue) && (
                <DetailRow label="3D view" value={<Link to={viewIn3dUrl(projectId, issue)} className="text-blueprint hover:text-blueprint-hover">Reopen exact view</Link>} />
              )}
              <DetailRow label="Created" value={formatDateTime(issue.createdAt)} />
              {issue.closedAt && <DetailRow label="Closed" value={formatDateTime(issue.closedAt)} />}
            </dl>
          </section>

          <div className="hidden lg:block space-y-6">
            {stepperVertical}
            {assignmentCard}
          </div>

          {(pendingRemindersQuery.data?.length ?? 0) > 0 && (
            <section className="panel p-6 space-y-2">
              <h2 className="text-base font-semibold text-ink-100">Scheduled reminders</h2>
              {pendingRemindersQuery.data!.map((r) => (
                <div key={r.id} className="flex items-start gap-2 text-xs">
                  <div className="min-w-0 flex-1">
                    <div className="text-ink-500">{formatDateTime(r.scheduledFor)}</div>
                    <div className="text-ink-100">{r.message}</div>
                  </div>
                  <button onClick={() => cancelReminderMutation.mutate(r.id)} disabled={cancelReminderMutation.isPending} className="btn-ghost !px-2 shrink-0">Cancel</button>
                </div>
              ))}
            </section>
          )}

          {!readOnly && <InlineRiskAssessment projectId={projectId} nodeType="issue" entityId={issueId} />}
        </aside>
      </div>

      <EmailComposerModal
        open={composeEmailOpen}
        onClose={() => setComposeEmailOpen(false)}
        projectId={projectId}
        prefill={{ subject: `${issue.issueNumber ?? ''}: ${issue.title}`.trim(), relatedRecordType: 'issue', relatedRecordId: issue.id }}
      />
    </div>
  );
}

function hasCameraState(issue: IssueDetailItem): boolean {
  return [issue.cameraPosX, issue.cameraPosY, issue.cameraPosZ, issue.cameraTargetX, issue.cameraTargetY, issue.cameraTargetZ]
    .every((v) => typeof v === 'number');
}

// Builds the "view in 3D" link: the model + (if present) the element GUID
// to re-select, plus (if present) the exact camera position/target to
// restore, so the viewer reopens looking at what the reporter actually saw
// rather than only re-selecting the element from its default angle.
function viewIn3dUrl(projectId: string, issue: IssueDetailItem): string {
  const modelId = issue.elementModelId ?? issue.modelId;
  const params = new URLSearchParams();
  if (issue.elementGuid) params.set('guid', issue.elementGuid);
  if (hasCameraState(issue)) {
    params.set('cx', String(issue.cameraPosX));
    params.set('cy', String(issue.cameraPosY));
    params.set('cz', String(issue.cameraPosZ));
    params.set('tx', String(issue.cameraTargetX));
    params.set('ty', String(issue.cameraTargetY));
    params.set('tz', String(issue.cameraTargetZ));
  }
  const query = params.toString();
  return `/projects/${projectId}/bim/${modelId}${query ? `?${query}` : ''}`;
}

function DetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2 text-sm">
      <dt className="text-ink-500 shrink-0">{label}</dt>
      <dd className="text-ink-100 font-medium text-right min-w-0 break-words">{value}</dd>
    </div>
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

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function EvidencePicker({ projectId, issueId, onDone }: { projectId: string; issueId: string; onDone: () => void }) {
  const queryClient = useQueryClient();
  const capturesQuery = useQuery({
    queryKey: ['captures', projectId, 'picker'],
    queryFn: () => listCaptures(projectId, { perPage: 30 }),
  });

  const attachMutation = useMutation({
    mutationFn: (captureId: string) => addEvidenceCapture(projectId, issueId, captureId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['issue-activities', projectId, issueId] });
      queryClient.invalidateQueries({ queryKey: ['issue-evidence', projectId, issueId] });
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

function BackIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Icon({ d, className = 'w-5 h-5' }: { d: string; className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}
const ChevronIcon = ({ className = 'w-4 h-4 opacity-70' }: { className?: string }) => <Icon d="M6 9l6 6 6-6" className={className} />;
const PinIcon = () => <Icon d="M12 21s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12zM12 11.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z" className="w-5 h-5 text-ink-500 shrink-0" />;
function DotsIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="w-5 h-5" fill="currentColor">
      <circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" />
    </svg>
  );
}

function PaperclipIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M21 12.5l-8.5 8.5a4 4 0 01-5.7-5.7L15.3 6.8a2.7 2.7 0 013.8 3.8L10.6 19a1.3 1.3 0 01-1.9-1.9l7.5-7.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
