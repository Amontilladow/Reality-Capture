import { confirmDialog } from '../../store/confirm.store';
import { isFinalIssueStatus } from '@engineeringos/types';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getIssue, closeIssue, deleteIssue, getActivities, listPendingIssueReminders, getIssueEvidence,
  type IssueDetailItem,
} from '../../lib/api/issues.api';
import { listCaptures } from '../../lib/api/captures.api';
import { EmailComposerModal } from '../email/EmailComposerModal';
import { EmailHistoryList } from '../email/EmailHistoryList';
import { InlineRiskAssessment } from '../risk/RiskIntelligenceSection';
import { getAssignableMembers } from '../../lib/api/projects.api';
import {
  STATUS_LABELS, PRIORITY_LABELS,
  ISSUE_TYPE_LABELS, ISSUE_STATUS_FLOW, ISSUE_DISCIPLINE_LABELS, ISSUE_CATEGORY_LABELS,
  getDeadlineTimer, TIMER_BADGE_CLASS, formatDeadline, formatDateTime,
} from '../../lib/constants/issue-constants';
import { ISSUE_STATUS_TONE, ISSUE_PRIORITY_TONE } from '../../lib/status-tone';
import { StatusBadge } from '../ui/Badge';
import { apiErrorMessage } from '../../lib/api/client';
import { Collapsible } from '../ui/Collapsible';
import { AnimatedButton } from '../ui/AnimatedIcon';
import aEdit from 'react-useanimations/lib/edit';
import aMail from 'react-useanimations/lib/mail';
import aSend from 'react-useanimations/lib/send';
import aBell from 'react-useanimations/lib/notification4';
import aZap from 'react-useanimations/lib/zap';
import aDownload from 'react-useanimations/lib/download';
import aNext from 'react-useanimations/lib/arrowRightCircle';
import aCheckCircle from 'react-useanimations/lib/checkCircle';
import aTrash from 'react-useanimations/lib/trash2';
import { SaveButton } from '../workspace/SaveButton';
import { Menu, type MenuSection } from '../ui/Menu';
import { invalidateIssue, invalidateProjectIssues, issueKeys } from '../../lib/issue-queries';
import { ChevronLeftIcon, DotsIcon } from '../ui/icons';
import { projectKeys, captureKeys } from '../../lib/query-keys';
import { memberLabel } from './issue-detail-shared';
import { useIssueDownloads } from './useIssueDownloads';
import { IssueForwardDialog } from './IssueForwardDialog';
import { IssueReminderPanel, IssueScheduledReminders } from './IssueReminderPanels';
import { IssueCorrectiveActionCard, IssueCorrectiveRecord, IssueVerificationCard } from './IssueVerificationPanels';
import { IssueAssignmentCard } from './IssueAssignmentCard';
import { IssueEvidenceSection } from './IssueEvidenceSection';
import { IssueActivityPanel } from './IssueActivityPanel';
import { useAuthStore } from '../../store/auth.store';
import { COMPANY_ROLE_WEIGHT } from '@engineeringos/types';
import { useProjectAccess } from '../../lib/hooks/use-project-access';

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

  const [composeEmailOpen, setComposeEmailOpen] = useState(false);
  // At most one of the forward and reminder panels is open.
  const [panel, setPanel] = useState<'forward' | 'reminder' | null>(null);
  const [closureOpen, setClosureOpen] = useState(false);
  const navigate = useNavigate();

  const issueQuery = useQuery({
    queryKey: issueKeys.detail(projectId, issueId),
    queryFn: () => getIssue(projectId, issueId),
  });

  const activitiesQuery = useQuery({
    queryKey: issueKeys.activities(projectId, issueId),
    queryFn: () => getActivities(projectId, issueId),
  });

  const membersQuery = useQuery({
    queryKey: projectKeys.assignableMembers(projectId),
    queryFn: () => getAssignableMembers(projectId),
  });

  const pendingRemindersQuery = useQuery({
    queryKey: issueKeys.scheduledReminders(projectId, issueId),
    queryFn: () => listPendingIssueReminders(projectId, issueId),
  });

  // Photos/videos from the pin this issue was raised from, if any; same
  // captures.location_id relationship PinPanel.tsx's own "History" grid
  // reads, so the two stay in sync automatically (adding a photo from
  // either side shows up in both). Distinct from the "Evidence photos"
  // section below (issue_captures, manually attached, unrelated pin or not).
  const pinCapturesQuery = useQuery({
    queryKey: captureKeys.pin(projectId, issueQuery.data?.locationId),
    queryFn: () => listCaptures(projectId, { locationId: issueQuery.data!.locationId, perPage: 50 }),
    enabled: Boolean(issueQuery.data?.locationId),
  });

  // F5: drives the Close button's client-side gating below; the backend
  // is the real enforcement point (close()/forceStatus()/bulkClose() all
  // reject with no evidence regardless of what this query returns).
  const evidenceQuery = useQuery({
    queryKey: issueKeys.evidence(projectId, issueId),
    queryFn: () => getIssueEvidence(projectId, issueId),
  });

  function invalidateAll() {
    invalidateIssue(queryClient, projectId, issueId);
  }

  // F5: closing an issue now requires (a) at least one evidence capture
  // attached and (b) a permitted-approver role (company admin or
  // engineering manager): "the creator can always close their own work"
  // is gone, enforced server-side by IssuesService.close().
  const closeMutation = useMutation({
    mutationFn: () => closeIssue(projectId, issueId),
    onSuccess: invalidateAll,
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteIssue(projectId, issueId),
    onSuccess: () => {
      invalidateProjectIssues(queryClient, projectId);
      onBack();
    },
  });

  const issue = issueQuery.data;

  const { downloading, downloadError, handleDownloadPdf, handleDownloadXls } = useIssueDownloads(projectId, issueId, issue);

  const can = useProjectAccess(projectId);
  const me = useAuthStore((s) => s.user);

  if (issueQuery.isLoading) return <div className="p-4 sm:p-6 text-sm text-ink-500">Loading…</div>;
  // A link to an issue that was deleted, or that this person can no longer
  // see, explains itself and offers a way back (user test 19 Dec 2026).
  if (!issue) return (
    <div className="px-6 pt-6 pb-10 space-y-4">
      <button onClick={onBack} className="flex items-center gap-2 text-xs text-ink-500 hover:text-ink-100 transition-colors">
        <ChevronLeftIcon /> Back to issues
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

  // The one obvious next step, worded for who is looking. Shown as a full-width banner under the header.
  const where = [issue.buildingName, issue.levelName, issue.locationName].filter(Boolean).join(' · ');
  const finished = isFinalIssueStatus(issue.status);
  // IssuesService.delete: the creator, or Engineering Manager and above.
  const canDelete = issue.createdBy === me?.id || (me ? COMPANY_ROLE_WEIGHT[me.companyRole] : 0) >= COMPANY_ROLE_WEIGHT.engineering_manager;
  const creatorName = issue.createdByName ?? 'the creator';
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
                  // No "read-only" claim: the record can still be edited and
                  // commented on (user test 19 Dec 2026: the banner said
                  // read-only while Save, Delete and comment were live).
                  ? `Verified and resolved by ${creatorName}.`
                  : 'This issue is closed.' }
              : !issue.assignedTo && !finished
                ? { tone: 'amber', eyebrow: 'No owner yet', text: 'Nobody is assigned. Forward it to someone so the work has an owner.', action: canForward ? 'Forward' : undefined, run: () => setPanel('forward') }
                : { tone: 'slate', eyebrow: 'In progress', text: `With ${issue.assignedToName ?? 'the assignee'}. No action required from you.` };
  const bannerClass = {
    teal: 'bg-blueprint/10 border-blueprint/50', amber: 'bg-warn/10 border-warn/50', red: 'bg-danger/10 border-danger/50',
    green: 'bg-ok/10 border-ok/50', slate: 'bg-ink-100/[0.04] border-ink-100/15',
  }[banner?.tone ?? 'slate'];
  const showCreatorOnly = !va?.isCreator && !finished && issue.status !== 'void';

  // Progress, as a vertical list: used in the side rail on desktop.
  const stepperVertical = ISSUE_STATUS_FLOW.includes(issue.status) ? (
    <section className="panel p-6" aria-label="Lifecycle progress">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-eyebrow font-bold uppercase tracking-[0.16em] text-ink-500">Progress</h2>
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
  const assignmentCard = (
    <IssueAssignmentCard
      issue={issue}
      activities={activitiesQuery.data}
      creatorName={creatorName}
      canForward={canForward}
      onForward={() => setPanel('forward')}
      nameById={nameById}
    />
  );

  const moreSections: MenuSection[] = [
    {
      heading: 'Issue',
      items: [
        ...(can.issuesEdit ? [{ label: 'Edit', anim: aEdit, onSelect: () => onEdit(issue) }] : []),
        ...(can.emailSend ? [{ label: 'Email', anim: aMail, onSelect: () => setComposeEmailOpen(true) }] : []),
        ...(canForward ? [{ label: 'Forward to…', anim: aSend, onSelect: () => setPanel('forward') }] : []),
        { label: 'Schedule reminder…', anim: aBell, onSelect: () => setPanel('reminder') },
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
        <ChevronLeftIcon /> Back to issues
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
            <h1 className="font-display text-2xl font-bold tracking-tight text-ink-100 break-words">{issue.title}</h1>
            <div className="flex flex-wrap items-center gap-2 text-sm text-ink-300">
              {where && <span className="flex items-center gap-2"><PinIcon />{where}</span>}
              {issue.discipline && ISSUE_DISCIPLINE_LABELS[issue.discipline] && <>{where && <span className="text-ink-500" aria-hidden="true">·</span>}<span>{ISSUE_DISCIPLINE_LABELS[issue.discipline]}</span></>}
              {issue.category && <>{(where || ISSUE_DISCIPLINE_LABELS[issue.discipline]) && <span className="text-ink-500" aria-hidden="true">·</span>}<span>{ISSUE_CATEGORY_LABELS[issue.category]}</span></>}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canForward && (
              <AnimatedButton animation={aSend} onClick={() => setPanel('forward')} className="btn-primary">Forward / Reassign</AnimatedButton>
            )}
            {canSubmit && (
              <AnimatedButton animation={aCheckCircle} onClick={() => document.getElementById('corrective-card')?.scrollIntoView({ behavior: 'smooth' })} className="btn-secondary">Submit corrective action</AnimatedButton>
            )}
            <SaveButton itemType="issue" itemId={issue.id} />
            {canDelete && (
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
                <span className={`mt-2 block text-eyebrow truncate max-sm:sr-only ${i === currentStepIdx ? 'text-ink-100 font-semibold' : 'text-ink-500'}`}>{STATUS_LABELS[s]}</span>
              </li>
            ))}
          </ol>
        )}
        {/* Five names do not fit across a phone, so it names the current one only. */}
        {ISSUE_STATUS_FLOW.includes(issue.status) && (
          <p aria-hidden="true" className="sm:hidden text-eyebrow font-semibold text-ink-100">
            Step {currentStepIdx + 1} of {ISSUE_STATUS_FLOW.length}: {STATUS_LABELS[issue.status]}
          </p>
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
      <IssueForwardDialog
        open={canForward && panel === 'forward'}
        projectId={projectId}
        issueId={issueId}
        issue={issue}
        members={members}
        creatorName={creatorName}
        onClose={() => setPanel(null)}
        onForwarded={() => { setPanel((p) => (p === 'forward' ? null : p)); invalidateAll(); }}
      />

      <IssueReminderPanel
        open={panel === 'reminder'}
        projectId={projectId}
        issueId={issueId}
        issue={issue}
        onClose={() => setPanel(null)}
        onScheduled={() => setPanel((p) => (p === 'reminder' ? null : p))}
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        <div className="lg:col-span-2 space-y-6 min-w-0">
      {/* D. Corrective action and closure. Only the person it is assigned to (or an authorised engineer) sees the form. */}
      <IssueCorrectiveActionCard
        visible={canSubmit}
        projectId={projectId}
        issueId={issueId}
        issue={issue}
        latestRejection={latestRejection}
        creatorName={creatorName}
        onSubmitted={invalidateAll}
      />

      {/* Read-only record of the closure loop, for everyone who has nothing to do. */}
      {!canSubmit && !canVerify && latestCorrective && (
        <IssueCorrectiveRecord issue={issue} latestCorrective={latestCorrective} latestVerified={latestVerified} creatorName={creatorName} />
      )}

      {/* Verification: strictly the person who opened the issue. */}
      <IssueVerificationCard
        visible={canVerify}
        projectId={projectId}
        issueId={issueId}
        issue={issue}
        latestCorrective={latestCorrective}
        evidenceCount={evidenceQuery.data?.length ?? 0}
        onVerified={invalidateAll}
      />

          {va?.canClose && !finished && (
            <section className="panel p-4 space-y-4">
              <button type="button" onClick={() => setClosureOpen((v) => !v)} aria-expanded={closureOpen} className="min-h-[44px] text-sm font-medium text-ink-300 hover:text-ink-100 flex items-center gap-2">
                Secondary action: operational closure <ChevronIcon className={`w-4 h-4 transition-transform ${closureOpen ? 'rotate-180' : ''}`} />
              </button>
              {closureOpen && (
                <div className="space-y-4">
                  <p className="text-xs text-ink-300">For engineering roles when site conditions need the issue closed administratively. It needs at least one photo, video or scanned document, and it is recorded in the history. It does not replace {creatorName}'s verification.</p>
                  <AnimatedButton animation={aCheckCircle} onClick={() => closeMutation.mutate()} disabled={!hasEvidence || closeMutation.isPending} className="btn-secondary">
                    {closeMutation.isPending ? 'Closing…' : hasEvidence ? 'Close issue' : 'Attach evidence first'}
                  </AnimatedButton>
                </div>
              )}
            </section>
          )}

          <div className="lg:hidden">{assignmentCard}</div>

          <section className="panel p-6">
            <h2 className="text-base font-bold text-ink-100 mb-2">What's wrong</h2>
            <p className="text-sm text-ink-300 whitespace-pre-line max-w-none">{issue.description || 'No description was given.'}</p>
          </section>

      {/* Evidence: F5: at least one evidence capture is required before
              this issue can be closed (enforced server-side; hasEvidence
              above just mirrors it for the Close action's state). */}
          <IssueEvidenceSection
            projectId={projectId}
            issueId={issueId}
            issue={issue}
            evidence={evidenceQuery.data}
            evidenceLoading={evidenceQuery.isLoading}
            pinCaptures={pinCapturesQuery.data?.data}
          />

          <Collapsible title="Activity & comments" count={activitiesQuery.data?.length ?? 0}>
            <IssueActivityPanel projectId={projectId} issueId={issueId} activities={activitiesQuery.data} />
          </Collapsible>

          {/* Email history: Phase 3G */}
          <Collapsible title="Email history">
            <EmailHistoryList projectId={projectId} relatedRecordType="issue" relatedRecordId={issueId} />
          </Collapsible>
        </div>

        <aside className="space-y-6 min-w-0">
          <section className="panel p-6">
            <h2 className="text-base font-bold text-ink-100 mb-2">Details</h2>
            <dl className="divide-y divide-ink-100/10">
              <DetailRow label="Assignee" value={issue.assignedToName ?? <span className="text-ink-500 font-normal">Not assigned</span>} />
              <DetailRow label="Due" value={<span className={timer.state === 'overdue' ? 'text-danger' : undefined}>{formatDeadline(issue.deadline)}</span>} />
              <DetailRow label="Type" value={ISSUE_TYPE_LABELS[issue.issueType]} />
              {issue.category && <DetailRow label="Category" value={ISSUE_CATEGORY_LABELS[issue.category]} />}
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

          <IssueScheduledReminders projectId={projectId} issueId={issueId} reminders={pendingRemindersQuery.data} />

          <InlineRiskAssessment projectId={projectId} nodeType="issue" entityId={issueId} />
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


function Icon({ d, className = 'w-5 h-5' }: { d: string; className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}
const ChevronIcon = ({ className = 'w-4 h-4 opacity-70' }: { className?: string }) => <Icon d="M6 9l6 6 6-6" className={className} />;
const PinIcon = () => <Icon d="M12 21s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12zM12 11.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z" className="w-5 h-5 text-ink-500 shrink-0" />;
