import { confirmDialog } from '../store/confirm.store';
import { useEffect, useState } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  RFI_DISCIPLINE_LABELS, RFI_IMPACT_LEVELS, RFI_IMPACT_LEVEL_LABELS, DRAWING_UPDATE_STATUS_LABELS,
  RFI_DOCUMENT_TYPES, RFI_DOCUMENT_TYPE_LABELS,
  PROJECT_ORGANIZATION_SLOTS, PROJECT_ORGANIZATION_SLOT_LABELS,
  RFI_EXTERNAL_ACCESS_ACTIONS, RFI_EXTERNAL_ACCESS_ACTION_LABELS,
  type RfiAttachmentKind, type RfiDocumentType, type ProjectOrganizationSlot, type RfiImpactLevel, type Rfi,
  type RfiExternalAccessAction,
} from '@engineeringos/types';
import { PageHeader } from '../components/layout/PageHeader';
import { SaveButton } from '../components/workspace/SaveButton';
import { AnimatedButton, WithAnimatedIcon } from '../components/ui/AnimatedIcon';
import aMail from 'react-useanimations/lib/mail';
import aTrash from 'react-useanimations/lib/trash2';
import aSave from 'react-useanimations/lib/save';
import aSend from 'react-useanimations/lib/send';
import aLink from 'react-useanimations/lib/link';
import aCopy from 'react-useanimations/lib/copy';
import aHelp from 'react-useanimations/lib/messageSquare';
import aReply from 'react-useanimations/lib/cornerUpLeft';
import aNext from 'react-useanimations/lib/arrowRightCircle';
import aCheckCircle from 'react-useanimations/lib/checkCircle';
import aReject from 'react-useanimations/lib/xOctagon';
import aReopen from 'react-useanimations/lib/rotateCcw';
import aDownload from 'react-useanimations/lib/download';
import aPaperclip from 'react-useanimations/lib/paperclip';
import { EmailComposerModal } from '../components/EmailComposerModal';
import { EmailHistoryList } from '../components/EmailHistoryList';
import { RichTextEditor, isRichTextEmpty } from '../components/ui/RichTextEditor';
import { InlineRiskAssessment } from '../components/RiskIntelligenceSection';
import {
  getRfi, updateRfi, submitRfi, requestClarification, respondToRfi, closeRfi, reopenRfi,
  submitRfiForReview, decideRfiReview,
  markRfiDrawingApplied, markRfiDrawingNotApplied, markRfiDrawingSentToSite, markRfiDrawingNotSentToSite,
  remindRfiDrawingUpdate,
  getRfiComments, addRfiComment, getRfiAttachments, uploadRfiAttachment, deleteRfiAttachment, deleteRfi,
  type RfiAttachment,
} from '../lib/rfis.api';
import {
  generateRfiExternalAccess, listRfiExternalAccess, revokeRfiExternalAccess,
} from '../lib/rfi-external-access.api';
import { getProject, getMembers, getPermissionGrants, getOrganizations, uploadOrganizationLogo } from '../lib/projects.api';
import { getProjectActivity } from '../lib/audit.api';
// exceljs (~1 MB) is only needed when a user exports; loaded on demand below.
import type { RfiWorkbookExtras } from '../lib/rfi-xls';
import {
  RFI_WORKFLOW_STATUS_LABELS, RFI_PRIORITY_LABELS,
  DRAWING_IMPACT_BADGE_CLASS,
} from '../lib/rfi-constants';
import { getDeadlineTimer, TIMER_BADGE_CLASS, formatDeadline, formatDateTime } from '../lib/issue-constants';
import { RFI_WORKFLOW_STATUS_TONE, RFI_PRIORITY_TONE } from '../lib/status-tone';
import { StatusBadge } from '../components/ui/Badge';
import { apiErrorMessage, apiDownload } from '../lib/api';
import { useAuthStore } from '../store/auth.store';
import { MobileFold } from '../components/ui/MobileFold';
import { Listbox } from '../components/ui/Listbox';
import { TakePhotoButton } from '../components/ui/TakePhotoButton';

// Source-status sets mirroring rfis.service.ts's own (server-authoritative;
// this only decides which action BUTTONS are worth showing; the backend
// enforces the real state machine and 400s on an illegal transition either way).
const CLARIFICATION_SOURCE_STATUSES = new Set(['submitted', 'open', 'under_review']);
const RESPOND_SOURCE_STATUSES = new Set(['submitted', 'open', 'under_review', 'awaiting_clarification']);
const REVIEW_SOURCE_STATUSES = new Set(['responded', 'answered']);
const TERMINAL_STATUSES = new Set(['closed', 'rejected', 'cancelled', 'void']);

export default function RfiDetailPage() {
  const { projectId, rfiId } = useParams<{ projectId: string; rfiId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((s) => s.user);

  const [questionDraft, setQuestionDraft] = useState('');
  const [answerDraft, setAnswerDraft] = useState('');
  const [costImpactLevel, setCostImpactLevel] = useState<RfiImpactLevel>('no');
  const [costImpactAmount, setCostImpactAmount] = useState('');
  const [costImpactCurrency, setCostImpactCurrency] = useState('');
  const [costImpactDescription, setCostImpactDescription] = useState('');
  const [timeImpactLevel, setTimeImpactLevel] = useState<RfiImpactLevel>('no');
  const [timeImpactDays, setTimeImpactDays] = useState('');
  const [timeImpactDescription, setTimeImpactDescription] = useState('');
  const [drawingImpactLevel, setDrawingImpactLevel] = useState<RfiImpactLevel>('no');
  const [drawingImpactDescription, setDrawingImpactDescription] = useState('');
  const [drawingUpdateOwnerId, setDrawingUpdateOwnerId] = useState('');
  const [composeEmailOpen, setComposeEmailOpen] = useState(false);
  const [clarifyOpen, setClarifyOpen] = useState(false);
  const [clarifyReason, setClarifyReason] = useState('');
  const [commentBody, setCommentBody] = useState('');
  const [commentOrgSlot, setCommentOrgSlot] = useState<ProjectOrganizationSlot | ''>('');
  const [reviewRejectOpen, setReviewRejectOpen] = useState(false);
  const [reviewRejectComment, setReviewRejectComment] = useState('');
  // Which party is closing this RFI: shared between the "Close RFI" and
  // review-approve buttons since only one can apply to a given RFI at a
  // time (an RFI is either closed directly or via an approved review, never
  // both). Required by the UI (buttons stay disabled until set) but stays
  // optional at the API/DTO level; see CloseRfiDto/DecideReviewDto's own
  // comments for why.
  const [closingOrgSlot, setClosingOrgSlot] = useState<ProjectOrganizationSlot | ''>('');

  // External access ("send for external response/review"): link generation form.
  const [extAction, setExtAction] = useState<RfiExternalAccessAction>('respond');
  const [extSlot, setExtSlot] = useState<ProjectOrganizationSlot>('ldc');
  const [extEmail, setExtEmail] = useState('');
  const [extName, setExtName] = useState('');
  const [extGeneratedUrl, setExtGeneratedUrl] = useState('');

  const rfiQuery = useQuery({
    queryKey: ['rfi', projectId, rfiId],
    queryFn: () => getRfi(projectId!, rfiId!),
    enabled: Boolean(projectId && rfiId),
  });

  const projectQuery = useQuery({
    queryKey: ['project', projectId],
    queryFn: () => getProject(projectId!),
    enabled: Boolean(projectId),
  });

  // Same query keys ManageMembersModal already uses for these two; an RFI
  // page opened from a project a user is already a member of very likely
  // hits a warm cache instead of firing new requests.
  const membersQuery = useQuery({
    queryKey: ['members', projectId],
    queryFn: () => getMembers(projectId!),
    enabled: Boolean(projectId),
  });
  const grantsQuery = useQuery({
    queryKey: ['permissionGrants', projectId],
    queryFn: () => getPermissionGrants(projectId!),
    enabled: Boolean(projectId),
  });

  const commentsQuery = useQuery({
    queryKey: ['rfi-comments', projectId, rfiId],
    queryFn: () => getRfiComments(projectId!, rfiId!),
    enabled: Boolean(projectId && rfiId),
  });

  const attachmentsQuery = useQuery({
    queryKey: ['rfi-attachments', projectId, rfiId],
    queryFn: () => getRfiAttachments(projectId!, rfiId!),
    enabled: Boolean(projectId && rfiId),
  });

  const externalAccessQuery = useQuery({
    queryKey: ['rfi-external-access', projectId, rfiId],
    queryFn: () => listRfiExternalAccess(projectId!, rfiId!),
    enabled: Boolean(projectId && rfiId),
  });

  // Same queryKey OrganizationSlotRow uses below: react-query shares the
  // one cached fetch between the two subscribers, so this doesn't add a
  // second network request. Needed here (not just inside OrganizationSlotRow)
  // so handleDownloadXls can thread the same already-loaded org data into
  // the XLS export the page already displays live.
  const organizationsQuery = useQuery({
    queryKey: ['project-organizations', projectId],
    queryFn: () => getOrganizations(projectId!),
    enabled: Boolean(projectId),
    retry: false,
  });

  // No dedicated "audit for one resource" endpoint exists; fetch the
  // project's audit feed and filter client-side to this RFI, per the ticket.
  // perPage raised well above the project-activity widget's default (10) so
  // an RFI with a long history of transitions isn't silently truncated.
  const auditQuery = useQuery({
    queryKey: ['audit-project', projectId, 'rfi-detail'],
    queryFn: () => getProjectActivity(projectId!, 200),
    enabled: Boolean(projectId),
  });

  const rfi = rfiQuery.data;

  useEffect(() => {
    if (rfi) {
      setQuestionDraft(rfi.question ?? '');
      setAnswerDraft(rfi.answer ?? '');
      setCostImpactLevel(rfi.costImpactLevel ?? (rfi.costImpact ? 'yes' : 'no'));
      setCostImpactAmount(rfi.costImpactAmount != null ? String(rfi.costImpactAmount) : '');
      setCostImpactCurrency(rfi.costImpactCurrency ?? '');
      setCostImpactDescription(rfi.costImpactDescription ?? '');
      setTimeImpactLevel(rfi.timeImpactLevel ?? (rfi.timeImpact ? 'yes' : 'no'));
      setTimeImpactDays(rfi.timeImpactDays != null ? String(rfi.timeImpactDays) : '');
      setTimeImpactDescription(rfi.timeImpactDescription ?? '');
      setDrawingImpactLevel(rfi.drawingImpactLevel ?? 'no');
      setDrawingImpactDescription(rfi.drawingImpactDescription ?? '');
      setDrawingUpdateOwnerId(rfi.drawingUpdateOwnerId ?? '');
    }
  }, [rfi]);

  function invalidateAll() {
    queryClient.invalidateQueries({ queryKey: ['rfi', projectId, rfiId] });
    queryClient.invalidateQueries({ queryKey: ['rfis', projectId] });
    queryClient.invalidateQueries({ queryKey: ['rfi-summary', projectId] });
    // Every workflow transition writes an audit_log row; keep the audit
    // trail panel in sync without requiring a manual page reload.
    queryClient.invalidateQueries({ queryKey: ['audit-project', projectId, 'rfi-detail'] });
  }

  // Saves the whole editable pre-response record in one PATCH (question
  // plus cost/time impact) rather than a separate mutation per field.
  // Triggered from both the RFI Information and Query section "Save"
  // buttons; either one saves everything, since both live under the same
  // canEditQuery gate and there's no reason to force two separate saves
  // for what's conceptually one editable record.
  const saveDraftMutation = useMutation({
    mutationFn: () => updateRfi(projectId!, rfiId!, {
      question: questionDraft,
      costImpactLevel,
      costImpactAmount: costImpactAmount.trim() ? Number(costImpactAmount) : undefined,
      costImpactCurrency: costImpactCurrency.trim() || undefined,
      costImpactDescription: costImpactDescription.trim() || undefined,
      timeImpactLevel,
      timeImpactDays: timeImpactDays.trim() ? Number(timeImpactDays) : undefined,
      timeImpactDescription: timeImpactDescription.trim() || undefined,
      drawingImpactLevel,
      drawingImpactDescription: drawingImpactDescription.trim() || undefined,
      drawingUpdateOwnerId: drawingImpactLevel !== 'no' ? drawingUpdateOwnerId || undefined : undefined,
    }),
    onSuccess: invalidateAll,
  });

  const markDrawingAppliedMutation = useMutation({
    mutationFn: () => markRfiDrawingApplied(projectId!, rfiId!),
    onSuccess: invalidateAll,
  });

  const markDrawingNotAppliedMutation = useMutation({
    mutationFn: () => markRfiDrawingNotApplied(projectId!, rfiId!),
    onSuccess: invalidateAll,
  });

  const markDrawingSentToSiteMutation = useMutation({
    mutationFn: () => markRfiDrawingSentToSite(projectId!, rfiId!),
    onSuccess: invalidateAll,
  });

  const markDrawingNotSentToSiteMutation = useMutation({
    mutationFn: () => markRfiDrawingNotSentToSite(projectId!, rfiId!),
    onSuccess: invalidateAll,
  });

  const [reminderSent, setReminderSent] = useState(false);
  const remindDrawingMutation = useMutation({
    mutationFn: () => remindRfiDrawingUpdate(projectId!, rfiId!),
    onSuccess: () => setReminderSent(true),
  });

  const submitMutation = useMutation({
    mutationFn: () => submitRfi(projectId!, rfiId!),
    onSuccess: invalidateAll,
  });

  const clarifyMutation = useMutation({
    mutationFn: () => requestClarification(projectId!, rfiId!, clarifyReason.trim()),
    onSuccess: () => {
      setClarifyOpen(false);
      setClarifyReason('');
      invalidateAll();
    },
  });

  const respondMutation = useMutation({
    mutationFn: () => respondToRfi(projectId!, rfiId!, answerDraft),
    onSuccess: invalidateAll,
  });

  const closeMutation = useMutation({
    mutationFn: () => closeRfi(projectId!, rfiId!, { organizationSlot: closingOrgSlot || undefined }),
    onSuccess: invalidateAll,
  });

  const reopenMutation = useMutation({
    mutationFn: () => reopenRfi(projectId!, rfiId!),
    onSuccess: invalidateAll,
  });

  const submitForReviewMutation = useMutation({
    mutationFn: () => submitRfiForReview(projectId!, rfiId!),
    onSuccess: invalidateAll,
  });

  const decideReviewMutation = useMutation({
    mutationFn: (payload: { decision: 'approved' | 'rejected'; comment?: string; organizationSlot?: ProjectOrganizationSlot }) =>
      decideRfiReview(projectId!, rfiId!, payload),
    onSuccess: () => {
      setReviewRejectOpen(false);
      setReviewRejectComment('');
      invalidateAll();
    },
  });

  const generateExternalAccessMutation = useMutation({
    mutationFn: () => generateRfiExternalAccess(projectId!, rfiId!, {
      organizationSlot: extSlot,
      action: extAction,
      recipientEmail: extEmail.trim(),
      recipientName: extName.trim() || undefined,
    }),
    onSuccess: (result) => {
      setExtGeneratedUrl(result.externalUrl);
      queryClient.invalidateQueries({ queryKey: ['rfi-external-access', projectId, rfiId] });
    },
  });

  const revokeExternalAccessMutation = useMutation({
    mutationFn: (accessId: string) => revokeRfiExternalAccess(projectId!, rfiId!, accessId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['rfi-external-access', projectId, rfiId] }),
  });

  const commentMutation = useMutation({
    mutationFn: () => addRfiComment(projectId!, rfiId!, {
      body: commentBody.trim(),
      organizationSlot: commentOrgSlot || undefined,
    }),
    onSuccess: () => {
      setCommentBody('');
      setCommentOrgSlot('');
      queryClient.invalidateQueries({ queryKey: ['rfi-comments', projectId, rfiId] });
      queryClient.invalidateQueries({ queryKey: ['audit-project', projectId, 'rfi-detail'] });
    },
  });

  const deleteRfiMutation = useMutation({
    mutationFn: () => deleteRfi(projectId!, rfiId!),
    onSuccess: () => {
      navigate(`/projects/${projectId}/rfis/${rfi?.raisedByOrganizationSlot === 'subcontractor' ? 'subcontractor' : 'main'}`);
    },
  });

  const [downloadError, setDownloadError] = useState('');
  const [downloading, setDownloading] = useState(false);
  async function handleDownloadPdf() {
    if (!rfi) return;
    setDownloadError('');
    setDownloading(true);
    try {
      await apiDownload(`/projects/${projectId}/rfis/${rfi.id}/pdf`, `${rfi.rfiNumber ?? rfi.id}.pdf`);
    } catch (err) {
      setDownloadError(apiErrorMessage(err));
    } finally {
      setDownloading(false);
    }
  }

  const [xlsError, setXlsError] = useState('');
  const [xlsWarning, setXlsWarning] = useState('');
  const [xlsDownloading, setXlsDownloading] = useState(false);
  async function handleDownloadXls() {
    if (!rfi) return;
    setXlsError('');
    setXlsWarning('');
    setXlsDownloading(true);
    try {
      // rfi-xls.ts's Rfi.status is still the legacy-only vocabulary (see the
      // comment on Rfi.status in packages/types/src/rfi.types.ts). For an RFI
      // in one of the new workflow statuses, its RFI_STATUS_LABELS lookup
      // still renders blank for that one row; a known, pre-existing gap,
      // not fixed here (out of scope: this ticket only threads the Phase 5
      // sections through, it doesn't touch the legacy status-label lookup).
      const extras: RfiWorkbookExtras = {
        organizations: (organizationsQuery.data ?? [])
          .filter((o) => o.name || o.logoUrl)
          .map((o) => ({ slot: o.slot, name: o.name, orgRef: o.orgRef, logoUrl: o.logoUrl })),
        queryStamp: rfi.queryStamp
          ? { uploadedBy: rfi.createdByName, dateTime: formatDateTime(rfi.updatedAt), stamp: rfi.queryStamp }
          : undefined,
        answerStamp: rfi.answerStamp
          ? { uploadedBy: rfi.answeredByName, dateTime: formatDateTime(rfi.answeredAt), stamp: rfi.answerStamp }
          : undefined,
        queryAttachments: queryAttachments.map((a) => ({
          id: a.id, filename: a.filename, documentType: a.documentType, documentTypeOther: a.documentTypeOther,
        })),
        responseAttachments: responseAttachments.map((a) => ({
          id: a.id, filename: a.filename, documentType: a.documentType, documentTypeOther: a.documentTypeOther,
        })),
        comments: (commentsQuery.data ?? []).map((c) => ({
          userName: c.userName, organizationSlot: c.organizationSlot, body: c.body, createdAt: formatDateTime(c.createdAt),
        })),
        auditEvents: rfiAudit.map((a) => ({
          action: a.action, userName: a.userName, occurredAt: formatDateTime(a.occurredAt),
        })),
      };
      const { downloadRfiXls } = await import('../lib/rfi-xls');
      const warnings = await downloadRfiXls(rfi as unknown as Rfi, projectQuery.data, extras);
      if (warnings.length > 0) setXlsWarning(warnings.join(' '));
    } catch (err) {
      setXlsError(apiErrorMessage(err));
    } finally {
      setXlsDownloading(false);
    }
  }

  if (!projectId || !rfiId) return null;

  if (rfiQuery.isLoading) {
    return (
      <>
        <PageHeader eyebrow={projectQuery.data?.name ?? 'Project'} title="RFI" />
        <div className="p-4 sm:p-6 text-sm text-ink-500">Loading…</div>
      </>
    );
  }

  if (!rfi) {
    return (
      <>
        <PageHeader eyebrow={projectQuery.data?.name ?? 'Project'} title="RFI" />
        <div className="p-4 sm:p-6 text-sm text-danger">RFI not found.</div>
      </>
    );
  }

  // ── Client-side permission gating (UX only) ─────────────────────────────
  // Optimistic/visual only; the backend's @RequireProjectPermission +
  // canManageRfiReview() (rfis.service.ts) are the real enforcement and will
  // 403 on a mistaken client-side allow. Mirrors that same bypass set:
  // super_admin, project_lead, or a 'manage_rfis' grant.
  const isSuperAdmin = currentUser?.companyRole === 'super_admin';
  const myMembership = (membersQuery.data ?? []).find((m) => m.userId === currentUser?.id);
  const isProjectLead = myMembership?.role === 'project_lead';
  // A 'subcontractor' project member's backend access is RFI-only
  // (SubcontractorRfiAccessGuard): email composing/history lives on
  // ProjectsController's own /emails route, outside that, so both are
  // hidden here rather than showing a control that would just 403.
  const isSubcontractor = myMembership?.role === 'subcontractor';
  const hasManageRfisGrant = (grantsQuery.data ?? []).some(
    (g) => g.userId === currentUser?.id && g.permission === 'manage_rfis',
  );
  const canManageRfis = isSuperAdmin || isProjectLead || hasManageRfisGrant;
  // The delete route is gated server-side on 'manage_project_records', a
  // broader/separate grant from 'manage_rfis' above; only super_admin and
  // project_lead hold it by default, so the button is restricted to those
  // rather than canManageRfis, which would show it to a manage_rfis-only
  // holder and then 403.
  const canDeleteRfi = isSuperAdmin || isProjectLead;
  const hasManageTeamGrant = (grantsQuery.data ?? []).some(
    (g) => g.userId === currentUser?.id && g.permission === 'manage_team',
  );
  // ManageMembersModal's own organizations section requires manage_team;
  // this inline shortcut also allows anyone who can already manage_rfis on
  // this project (i.e. can already answer/close it), since fixing a wrong
  // logo while working an RFI is a much smaller ask than full org/contact
  // editing. Without this OR, a user with only manage_rfis (the common
  // case for whoever's actually driving an RFI to completion) saw no
  // upload control at all despite being trusted to run the RFI itself.
  const canManageOrganizations = isSuperAdmin || isProjectLead || hasManageTeamGrant || canManageRfis;
  const isCreator = rfi.createdBy === currentUser?.id;

  // Editable regardless of status, per explicit request; the record (query,
  // cost/time impact) stays editable by its creator or a manage_rfis holder
  // even after it's been answered or closed, not just up to submission.
  const canEditQuery = isCreator || canManageRfis;
  const canSubmit = rfi.status === 'draft' && (isCreator || canManageRfis);
  const canRequestClarification = canManageRfis && CLARIFICATION_SOURCE_STATUSES.has(rfi.status);
  const canRespond = canManageRfis && RESPOND_SOURCE_STATUSES.has(rfi.status);
  const canClose = canManageRfis && !TERMINAL_STATUSES.has(rfi.status);
  const canReopen = canManageRfis && rfi.status === 'closed';
  const canSubmitForReview = canManageRfis && REVIEW_SOURCE_STATUSES.has(rfi.status);
  const canDecideReview = canManageRfis && rfi.status === 'under_review';
  // Same manage_rfis gate as respond/close/reopen: generating a link that
  // can answer or close this RFI on someone's behalf is exactly as sensitive.
  const canManageExternalAccess = canManageRfis;

  const queryAttachments = (attachmentsQuery.data ?? []).filter((a) => (a.kind ?? 'query') === 'query');
  const responseAttachments = (attachmentsQuery.data ?? []).filter((a) => a.kind === 'response');
  const rfiAudit = (auditQuery.data ?? []).filter((a) => a.resourceType === 'rfi' && a.resourceId === rfiId);
  // getDeadlineTimer is typed for IssueStatus, but its only status-aware
  // branch is a plain string check against 'closed'/'void'; both of which
  // are also legal RfiWorkflowStatus values, so this is functionally correct
  // at runtime; the cast only papers over the two enums not overlapping at
  // the type level. Reused verbatim per the ticket rather than forking a
  // second copy of the ok/warn/overdue timer logic for RFIs.
  const dueTimer = getDeadlineTimer(rfi.dueDate, rfi.status as never);

  return (
    <>
      <PageHeader
        eyebrow={projectQuery.data?.name ?? 'Project'}
        title={rfi.rfiNumber ?? 'RFI'}
        actions={
          <>
            <SaveButton itemType="rfi" itemId={rfi.id} />
            {!isSubcontractor && (
              <AnimatedButton animation={aMail} onClick={() => setComposeEmailOpen(true)} className="btn-secondary ">
                Email
              </AnimatedButton>
            )}
            {canDeleteRfi && (
              <AnimatedButton animation={aTrash} interaction="hover"
                onClick={async () => { if (await confirmDialog('Delete this RFI? This cannot be undone.')) deleteRfiMutation.mutate(); }}
                disabled={deleteRfiMutation.isPending}
                className="btn-secondary !text-danger"
              >
                {deleteRfiMutation.isPending ? 'Deleting…' : 'Delete'}
              </AnimatedButton>
            )}
            <Link
              to={`/projects/${projectId}/rfis/${rfi.raisedByOrganizationSlot === 'subcontractor' ? 'subcontractor' : 'main'}`}
              className="btn-ghost !px-2 !py-2 "
            >
              <BackIcon /> Back to RFIs
            </Link>
          </>
        }
      />
      {deleteRfiMutation.isError && (
        <div className="px-6 pt-4 text-xs text-danger">{apiErrorMessage(deleteRfiMutation.error)}</div>
      )}

      {projectId && (
        <EmailComposerModal
          open={composeEmailOpen}
          onClose={() => setComposeEmailOpen(false)}
          projectId={projectId}
          prefill={{ subject: `${rfi.rfiNumber ?? ''}: ${rfi.subject}`.trim(), relatedRecordType: 'rfi', relatedRecordId: rfi.id }}
        />
      )}

      <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6">
        {/* Title + status strip */}
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <p className="font-mono text-xs font-semibold text-blueprint mb-2">{rfi.rfiNumber ?? 'RFI'}</p>
            <h2 className="font-display text-xl font-bold tracking-tight text-ink-100 mb-4 max-w-3xl">{rfi.subject}</h2>
            <div className="flex items-center gap-2 flex-wrap">
              <StatusBadge tone={RFI_WORKFLOW_STATUS_TONE[rfi.status]} label={RFI_WORKFLOW_STATUS_LABELS[rfi.status]} />
              <StatusBadge tone={RFI_PRIORITY_TONE[rfi.priority]} label={RFI_PRIORITY_LABELS[rfi.priority]} />
              {rfi.discipline && (
                <span className="badge bg-base-700 text-ink-500">
                  {RFI_DISCIPLINE_LABELS[rfi.discipline]}
                  {rfi.discipline === 'other' && rfi.disciplineOther ? ` (${rfi.disciplineOther})` : ''}
                </span>
              )}
              <span className={`badge ${TIMER_BADGE_CLASS[dueTimer.state]}`} title={`Due ${formatDeadline(rfi.dueDate)}`}>
                {dueTimer.label}
              </span>
              {/* Drawing/Model Updated never shows any control at all when
                  status is 'no'; there is deliberately no third "not
                  applicable" state to render around (see migration 044's
                  own comment). */}
              {(rfi.drawingImpactLevel ?? 'no') !== 'no' && (
                <>
                  <span className={DRAWING_IMPACT_BADGE_CLASS}>
                    Drawing/Model Updated: {DRAWING_UPDATE_STATUS_LABELS[rfi.drawingImpactLevel ?? 'no']}
                  </span>
                  {canEditQuery && (
                    <button
                      onClick={() => (rfi.drawingUpdateApplied ? markDrawingNotAppliedMutation.mutate() : markDrawingAppliedMutation.mutate())}
                      disabled={markDrawingAppliedMutation.isPending || markDrawingNotAppliedMutation.isPending}
                      className={`badge ${rfi.drawingUpdateApplied ? 'bg-ok/15 text-ok' : 'bg-base-600 text-ink-300'} cursor-pointer`}
                      title="Whether the drawing/model itself has been updated"
                    >
                      {rfi.drawingUpdateApplied ? '✓ Applied' : 'Not applied'}
                    </button>
                  )}
                  {canEditQuery && (
                    <button
                      onClick={() => (rfi.drawingUpdateSentToSite ? markDrawingNotSentToSiteMutation.mutate() : markDrawingSentToSiteMutation.mutate())}
                      disabled={markDrawingSentToSiteMutation.isPending || markDrawingNotSentToSiteMutation.isPending}
                      className={`badge ${rfi.drawingUpdateSentToSite ? 'bg-ok/15 text-ok' : 'bg-base-600 text-ink-300'} cursor-pointer`}
                      title="Whether the updated drawing/model has been sent to the site team"
                    >
                      {rfi.drawingUpdateSentToSite ? '✓ Sent to site' : 'Not sent to site'}
                    </button>
                  )}
                  {!rfi.drawingUpdateApplied && canManageRfis && (
                    <button
                      onClick={() => remindDrawingMutation.mutate()}
                      disabled={remindDrawingMutation.isPending}
                      className="text-blueprint hover:text-blueprint-hover text-xs underline"
                    >
                      {remindDrawingMutation.isPending ? 'Sending…' : reminderSent ? 'Reminder sent' : 'Send reminder'}
                    </button>
                  )}
                </>
              )}
            </div>
            {remindDrawingMutation.isError && <p className="field-error mt-2">{apiErrorMessage(remindDrawingMutation.error)}</p>}
            {markDrawingSentToSiteMutation.isError && <p className="field-error mt-2">{apiErrorMessage(markDrawingSentToSiteMutation.error)}</p>}
            {markDrawingNotSentToSiteMutation.isError && <p className="field-error mt-2">{apiErrorMessage(markDrawingNotSentToSiteMutation.error)}</p>}
            {/* Who closed it, as which party; historical RFIs closed before
                this shipped have all four fields null and render nothing
                extra here, no placeholder/error. Additive only; the
                audit-events timeline below is untouched. */}
            {rfi.status === 'closed' && rfi.closedAt && (
              <p className="text-xs text-ink-500 mt-2">
                Closed by {rfi.closedByName ?? rfi.closedByExternalEmail ?? 'Unknown'}
                {rfi.closedAsOrganizationSlot ? ` (${PROJECT_ORGANIZATION_SLOT_LABELS[rfi.closedAsOrganizationSlot]})` : ''}
                {' on '}{formatDateTime(rfi.closedAt)}
              </p>
            )}
          </div>
        </div>

        {/* Two columns on wide screens: the conversation (query, comments,
            response, audit) on the left, the record's facts on the right.
            Phones keep the original order: facts first, then the conversation. */}
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_26rem] items-start">
          <aside aria-label="RFI facts" className="space-y-6 min-w-0 xl:col-start-2 xl:row-start-1">
            {/* 5-organization header row: live since Phase 4 (project_organizations
                admin endpoints + ManageMembersModal's "Project Organizations"
                section). See OrganizationSlotRow below. */}
            <OrganizationSlotRow projectId={projectId} canEdit={canManageOrganizations} />

            {/* Email history: Phase 3G. Hidden for a subcontractor (see
                isSubcontractor's own comment) rather than rendering and letting
                its query 403. */}
            {!isSubcontractor && (
              <MobileFold title="Email history">
              <section className="panel tick-frame p-6">
                <div className="field-label mb-4">Email history</div>
                <EmailHistoryList projectId={projectId} relatedRecordType="rfi" relatedRecordId={rfi.id} />
              </section>
              </MobileFold>
            )}

            {/* RFI Information */}
            <section className="panel tick-frame p-6">
              <div className="flex items-center justify-between mb-4">
                <div className="field-label !mb-0">RFI information</div>
                {canEditQuery && (
                  <AnimatedButton animation={aSave}
                    onClick={() => saveDraftMutation.mutate()}
                    disabled={saveDraftMutation.isPending}
                    className="btn-secondary !px-4 !py-2 "
                  >
                    {saveDraftMutation.isPending ? 'Saving…' : 'Save'}
                  </AnimatedButton>
                )}
              </div>
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-2 gap-x-6 gap-y-4 text-sm">
                <InfoRow label="RFI number" value={rfi.rfiNumber ?? '—'} mono />
                <InfoRow label="Discipline" value={rfi.discipline ? RFI_DISCIPLINE_LABELS[rfi.discipline] : '—'} />
                <InfoRow label="Priority" value={RFI_PRIORITY_LABELS[rfi.priority]} />
                <InfoRow label="Raised by" value={rfi.createdByName ?? '—'} />
                <InfoRow label="Assigned to" value={rfi.assignedToName ?? 'Unassigned'} />
                <InfoRow label="Due date" value={formatDeadline(rfi.dueDate)} />
                <InfoRow label="Created" value={formatDateTime(rfi.createdAt)} />
                {rfi.answeredAt && <InfoRow label="Answered" value={formatDateTime(rfi.answeredAt)} />}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-1 gap-4 mt-4 pt-4 border-t border-ink-100/10">
                {canEditQuery ? (
                  <>
                    <ImpactEditor
                      title="Cost impact"
                      level={costImpactLevel}
                      onLevelChange={setCostImpactLevel}
                      amount={costImpactAmount}
                      onAmountChange={setCostImpactAmount}
                      currency={costImpactCurrency}
                      onCurrencyChange={setCostImpactCurrency}
                      description={costImpactDescription}
                      onDescriptionChange={setCostImpactDescription}
                    />
                    <ImpactEditor
                      title="Time impact"
                      level={timeImpactLevel}
                      onLevelChange={setTimeImpactLevel}
                      days={timeImpactDays}
                      onDaysChange={setTimeImpactDays}
                      description={timeImpactDescription}
                      onDescriptionChange={setTimeImpactDescription}
                    />
                    <div>
                      <ImpactEditor
                        title="Drawing/model updated"
                        level={drawingImpactLevel}
                        onLevelChange={setDrawingImpactLevel}
                        description={drawingImpactDescription}
                        onDescriptionChange={setDrawingImpactDescription}
                        labels={DRAWING_UPDATE_STATUS_LABELS}
                      />
                      {/* Only meaningfully shown once level isn't 'no', per the
                          ticket; defaults to whoever assigned_to is already set
                          to the first time impact is raised, editable from there. */}
                      {drawingImpactLevel !== 'no' && (
                        <div className="mt-2">
                          <div className="text-xs text-ink-500 mb-2">Drawing update owner</div>
                          <Listbox aria-label="Drawing update owner"
                            className="field-input !py-2 text-xs w-full"
                            value={drawingUpdateOwnerId}
                            onChange={(e) => setDrawingUpdateOwnerId(e.target.value)}
                          >
                            <option value="">Unassigned</option>
                            {(membersQuery.data ?? []).map((m) => (
                              <option key={m.userId} value={m.userId}>{[m.firstName, m.lastName].filter(Boolean).join(' ') || m.email}</option>
                            ))}
                          </Listbox>
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <ImpactSummary
                      title="Cost impact"
                      level={rfi.costImpactLevel}
                      legacyBool={rfi.costImpact}
                      amount={rfi.costImpactAmount}
                      currency={rfi.costImpactCurrency}
                      description={rfi.costImpactDescription}
                    />
                    <ImpactSummary
                      title="Time impact"
                      level={rfi.timeImpactLevel}
                      legacyBool={rfi.timeImpact}
                      days={rfi.timeImpactDays}
                      description={rfi.timeImpactDescription}
                    />
                    <div>
                      <ImpactSummary
                        title="Drawing/model updated"
                        level={rfi.drawingImpactLevel}
                        description={rfi.drawingImpactDescription}
                        labels={DRAWING_UPDATE_STATUS_LABELS}
                      />
                      {(rfi.drawingImpactLevel ?? 'no') !== 'no' && (
                        <div className="mt-2 text-xs text-ink-500">
                          Owner: <span className="text-ink-100">{rfi.drawingUpdateOwnerName ?? rfi.assignedToName ?? 'Unassigned'}</span>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            </section>

            {/* Human Risk Assessment */}
            <MobileFold title="Risk assessment" summary="Probability × impact">
            <section className="panel tick-frame p-6">
              <InlineRiskAssessment projectId={projectId} nodeType="rfi" entityId={rfiId} />
            </section>
            </MobileFold>
          </aside>
          <div className="space-y-6 min-w-0 xl:col-start-1 xl:row-start-1">
            {/* Query */}
            <section className="panel tick-frame p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div className="field-label !mb-0">Query</div>
                {canEditQuery && (
                  <AnimatedButton animation={aSave}
                    onClick={() => saveDraftMutation.mutate()}
                    disabled={saveDraftMutation.isPending}
                    className="btn-secondary !px-4 !py-2 "
                  >
                    {saveDraftMutation.isPending ? 'Saving…' : 'Save draft'}
                  </AnimatedButton>
                )}
              </div>
              <RichTextEditor
                value={questionDraft}
                onChange={setQuestionDraft}
                readOnly={!canEditQuery}
                placeholder="Describe the question that needs a formal answer…"
              />
              {saveDraftMutation.isError && <p className="field-error">{apiErrorMessage(saveDraftMutation.error)}</p>}

              {rfi.queryStamp && (
                <StampPanel
                  title="Query upload stamp"
                  uploadedBy={rfi.createdByName}
                  // rfis.service.ts's submit() writes query_stamp but there is no
                  // dedicated submittedAt column; updatedAt is the closest
                  // available timestamp for "when the stamp was generated"
                  // (submit() is the only thing that updates the row at that
                  // point). Judgment call, flagged for review.
                  dateTime={rfi.updatedAt}
                  stamp={rfi.queryStamp}
                />
              )}

              <AttachmentSection
                projectId={projectId}
                rfiId={rfiId}
                kind="query"
                attachments={queryAttachments}
                canUpload
                onChanged={() => queryClient.invalidateQueries({ queryKey: ['rfi-attachments', projectId, rfiId] })}
              />
            </section>

            {/* Communication / Clarifications */}
            <section className="panel tick-frame p-6 space-y-4">
              <div className="field-label">Communication / Clarifications ({commentsQuery.data?.length ?? 0})</div>
              <div className="space-y-2">
                {(commentsQuery.data ?? []).map((c) => (
                  <div key={c.id} className="bg-base-700/40 rounded px-4 py-2 text-sm">
                    <div className="flex items-center gap-2 text-xs text-ink-500 mb-2">
                      <span className="font-medium text-ink-300">{c.userName ?? 'Someone'}</span>
                      {c.organizationSlot && (
                        <span className="badge bg-base-600 text-ink-500">{PROJECT_ORGANIZATION_SLOT_LABELS[c.organizationSlot]}</span>
                      )}
                      <span className="ml-auto">{formatDateTime(c.createdAt)}</span>
                    </div>
                    <p className="text-ink-100 whitespace-pre-wrap">{c.body}</p>
                  </div>
                ))}
                {commentsQuery.isSuccess && commentsQuery.data?.length === 0 && (
                  <p className="text-sm text-ink-500">No comments yet.</p>
                )}
              </div>

              <div className="flex gap-2 items-start pt-2">
                <Listbox aria-label="Comment as organization"
                  className="field-input w-auto shrink-0"
                  value={commentOrgSlot}
                  onChange={(e) => setCommentOrgSlot(e.target.value as ProjectOrganizationSlot | '')}
                  title="Speaking on behalf of…"
                >
                  <option value="">No org tag</option>
                  {PROJECT_ORGANIZATION_SLOTS.map((slot) => (
                    <option key={slot} value={slot}>{PROJECT_ORGANIZATION_SLOT_LABELS[slot]}</option>
                  ))}
                </Listbox>
                <input
                  className="field-input"
                  placeholder="Add a comment…"
                  value={commentBody}
                  onChange={(e) => setCommentBody(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && commentBody.trim()) commentMutation.mutate(); }}
                />
                <AnimatedButton animation={aSend}
                  onClick={() => commentMutation.mutate()}
                  disabled={!commentBody.trim() || commentMutation.isPending}
                  className="btn-primary !px-4 shrink-0"
                >
                  Send
                </AnimatedButton>
              </div>
              {commentMutation.isError && <p className="field-error">{apiErrorMessage(commentMutation.error)}</p>}
            </section>

            {/* Response / Answer */}
            <section className="panel tick-frame p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div className="field-label !mb-0">Response</div>
              </div>
              <RichTextEditor
                value={answerDraft}
                onChange={setAnswerDraft}
                readOnly={!canRespond}
                placeholder="Write the formal response…"
              />
              {respondMutation.isError && <p className="field-error">{apiErrorMessage(respondMutation.error)}</p>}

              {rfi.answerStamp && (
                <StampPanel
                  title="Answer upload stamp"
                  uploadedBy={rfi.answeredByName}
                  dateTime={rfi.answeredAt}
                  stamp={rfi.answerStamp}
                />
              )}

              <AttachmentSection
                projectId={projectId}
                rfiId={rfiId}
                kind="response"
                attachments={responseAttachments}
                canUpload={canManageRfis}
                onChanged={() => queryClient.invalidateQueries({ queryKey: ['rfi-attachments', projectId, rfiId] })}
              />
            </section>

            {/* External access: lets a Lead Design Consultant/PMC/Client respond
                to or review this one RFI without an M4OS account. No
                real email is sent here; the generated link is shown for
                copy-paste into whatever email/WhatsApp the internal user already
                uses (real transactional delivery is out of scope). */}
            {canManageExternalAccess && (
              <MobileFold title="External access" summary="Share this RFI with someone outside the platform">
              <section className="panel tick-frame p-6 space-y-4">
                <div className="field-label !mb-0">External access</div>
                <p className="text-xs text-ink-500">
                  Generate a link for a stakeholder with no M4OS account (e.g. the Lead Design
                  Consultant, PMC, or Client) to respond to, review, or comment on this one RFI.
                </p>

                <div className="grid grid-cols-2 md:grid-cols-4 gap-2 items-end">
                  <div>
                    <div className="text-xs text-ink-500 mb-2">Action</div>
                    <Listbox aria-label="External access action"
                      className="field-input !py-2 text-xs"
                      value={extAction}
                      onChange={(e) => {
                        const action = e.target.value as RfiExternalAccessAction;
                        setExtAction(action);
                        setExtSlot(action === 'review' ? 'client' : 'ldc');
                      }}
                    >
                      {RFI_EXTERNAL_ACCESS_ACTIONS.map((a) => (
                        <option key={a} value={a}>{RFI_EXTERNAL_ACCESS_ACTION_LABELS[a]}</option>
                      ))}
                    </Listbox>
                  </div>
                  <div>
                    <div className="text-xs text-ink-500 mb-2">Organization</div>
                    <Listbox aria-label="Organization slot"
                      className="field-input !py-2 text-xs"
                      value={extSlot}
                      onChange={(e) => {
                        const slot = e.target.value as ProjectOrganizationSlot;
                        setExtSlot(slot);
                        const org = (organizationsQuery.data ?? []).find((o) => o.slot === slot);
                        setExtEmail(org?.contactEmail ?? '');
                        setExtName(org?.contactName ?? '');
                      }}
                    >
                      {PROJECT_ORGANIZATION_SLOTS.map((slot) => (
                        <option key={slot} value={slot}>{PROJECT_ORGANIZATION_SLOT_LABELS[slot]}</option>
                      ))}
                    </Listbox>
                  </div>
                  <div>
                    <div className="text-xs text-ink-500 mb-2">Recipient email</div>
                    <input
                      type="email"
                      className="field-input !py-2 text-xs"
                      placeholder="name@company.com"
                      value={extEmail}
                      onChange={(e) => setExtEmail(e.target.value)}
                    />
                  </div>
                  <div>
                    <div className="text-xs text-ink-500 mb-2">Recipient name (optional)</div>
                    <input
                      className="field-input !py-2 text-xs"
                      placeholder="Jane Doe"
                      value={extName}
                      onChange={(e) => setExtName(e.target.value)}
                    />
                  </div>
                </div>

                <AnimatedButton animation={aLink}
                  onClick={() => generateExternalAccessMutation.mutate()}
                  disabled={!extEmail.trim() || generateExternalAccessMutation.isPending}
                  className="btn-primary !px-4 !py-2 "
                >
                  {generateExternalAccessMutation.isPending ? 'Generating…' : 'Generate link'}
                </AnimatedButton>
                {generateExternalAccessMutation.isError && (
                  <p className="field-error">{apiErrorMessage(generateExternalAccessMutation.error)}</p>
                )}
                {extGeneratedUrl && (
                  <div className="flex items-center gap-2">
                    <input readOnly className="field-input !py-2 text-xs font-mono" value={extGeneratedUrl} onFocus={(e) => e.target.select()} />
                    <AnimatedButton animation={aCopy}
                      onClick={() => navigator.clipboard.writeText(extGeneratedUrl)}
                      className="btn-secondary !px-4 !py-2 shrink-0"
                    >
                      Copy
                    </AnimatedButton>
                  </div>
                )}
                {extGeneratedUrl && (
                  <p className="text-xs text-ink-500">
                    No email is sent automatically. Copy this link and paste it into an email or message to the recipient.
                  </p>
                )}

                <div className="pt-2 border-t border-base-600 space-y-2">
                  {(externalAccessQuery.data ?? []).length === 0 && (
                    <p className="text-xs text-ink-500">No external access links generated yet.</p>
                  )}
                  {(externalAccessQuery.data ?? []).map((a) => {
                    const isRevoked = Boolean(a.revokedAt);
                    const isExpired = !isRevoked && new Date(a.expiresAt) <= new Date();
                    const statusLabel = isRevoked ? 'Revoked' : isExpired ? 'Expired' : 'Active';
                    const statusClass = isRevoked || isExpired ? 'bg-base-700 text-ink-500' : 'bg-ok/15 text-ok';
                    return (
                      <div key={a.id} className="flex items-center gap-2 text-xs flex-wrap bg-base-700/40 rounded px-4 py-2">
                        <span className={`badge ${statusClass}`}>{statusLabel}</span>
                        <span className="badge bg-base-600 text-ink-500">{PROJECT_ORGANIZATION_SLOT_LABELS[a.organizationSlot]}</span>
                        <span className="text-ink-300">{RFI_EXTERNAL_ACCESS_ACTION_LABELS[a.action]}</span>
                        <span className="text-ink-500">{a.recipientEmail}</span>
                        <span className="ml-auto text-ink-500">Expires {formatDateTime(a.expiresAt)}</span>
                        {!isRevoked && !isExpired && (
                          <button
                            onClick={() => revokeExternalAccessMutation.mutate(a.id)}
                            disabled={revokeExternalAccessMutation.isPending}
                            className="text-danger hover:text-danger/80"
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                    );
                  })}
                  {revokeExternalAccessMutation.isError && <p className="field-error">{apiErrorMessage(revokeExternalAccessMutation.error)}</p>}
                </div>
              </section>
              </MobileFold>
            )}

            {/* Audit trail */}
            <MobileFold title="Audit trail" summary={rfiAudit.length === 0 ? 'No events yet' : `${rfiAudit.length} events`}>
            <section className="panel tick-frame p-6 space-y-2">
              <div className="field-label">Audit trail</div>
              {rfiAudit.length === 0 && <p className="text-sm text-ink-500">No audit events recorded for this RFI yet.</p>}
              <div className="space-y-2">
                {rfiAudit.map((a) => (
                  <div key={a.id} className="flex items-center gap-2 text-xs text-ink-500">
                    <span className="font-mono text-ink-300">{a.action}</span>
                    <span>{a.userName ?? 'System'}</span>
                    <span className="ml-auto">{formatDateTime(a.occurredAt)}</span>
                  </div>
                ))}
              </div>
            </section>
            </MobileFold>
          </div>
        </div>

        {downloadError && <p className="field-error">{downloadError}</p>}
        {xlsError && <p className="field-error">{xlsError}</p>}
        {xlsWarning && <p className="text-xs text-warn">{xlsWarning}</p>}

        {/* Action buttons */}
        <div className="flex flex-wrap gap-2 pt-2 border-t border-base-600">
          {canSubmit && (
            <AnimatedButton animation={aSend} onClick={() => submitMutation.mutate()} disabled={submitMutation.isPending} className="btn-primary !px-4 !py-2 ">
              {submitMutation.isPending ? 'Submitting…' : 'Submit'}
            </AnimatedButton>
          )}

          {canRequestClarification && !clarifyOpen && (
            <AnimatedButton animation={aHelp} onClick={() => setClarifyOpen(true)} className="btn-secondary !px-4 !py-2 ">
              Request clarification
            </AnimatedButton>
          )}
          {canRequestClarification && clarifyOpen && (
            <div className="flex items-center gap-2">
              <input
                className="field-input !py-2 text-xs"
                placeholder="Reason…"
                value={clarifyReason}
                onChange={(e) => setClarifyReason(e.target.value)}
              />
              <AnimatedButton animation={aSend}
                onClick={() => clarifyMutation.mutate()}
                disabled={!clarifyReason.trim() || clarifyMutation.isPending}
                className="btn-primary !px-4 !py-2 "
              >
                Send
              </AnimatedButton>
              <button onClick={() => setClarifyOpen(false)} className="btn-ghost !px-2 !py-2 ">Cancel</button>
            </div>
          )}
          {clarifyMutation.isError && <p className="field-error">{apiErrorMessage(clarifyMutation.error)}</p>}

          {canRespond && (
            <AnimatedButton animation={aReply}
              onClick={() => respondMutation.mutate()}
              disabled={isRichTextEmpty(answerDraft) || respondMutation.isPending}
              className="btn-primary !px-4 !py-2 "
            >
              {respondMutation.isPending ? 'Submitting…' : 'Respond'}
            </AnimatedButton>
          )}
          {canSubmitForReview && (
            <AnimatedButton animation={aNext}
              onClick={() => submitForReviewMutation.mutate()}
              disabled={submitForReviewMutation.isPending}
              className="btn-secondary !px-4 !py-2 "
            >
              {submitForReviewMutation.isPending ? 'Sending…' : 'Submit for review'}
            </AnimatedButton>
          )}
          {submitForReviewMutation.isError && <p className="field-error">{apiErrorMessage(submitForReviewMutation.error)}</p>}

          {(canDecideReview || canClose) && (
            <Listbox aria-label="Closing organization"
              value={closingOrgSlot}
              onChange={(e) => setClosingOrgSlot(e.target.value as ProjectOrganizationSlot | '')}
              className="field-input w-auto !py-2 text-xs"
              title="Which party is closing this RFI, required before Close RFI / Approve & close will submit"
            >
              <option value="">Closing as…</option>
              {PROJECT_ORGANIZATION_SLOTS.map((slot) => (
                <option key={slot} value={slot}>{PROJECT_ORGANIZATION_SLOT_LABELS[slot]}</option>
              ))}
            </Listbox>
          )}

          {canDecideReview && !reviewRejectOpen && (
            <>
              <AnimatedButton animation={aCheckCircle}
                onClick={() => decideReviewMutation.mutate({ decision: 'approved', organizationSlot: closingOrgSlot || undefined })}
                disabled={!closingOrgSlot || decideReviewMutation.isPending}
                className="btn-primary !px-4 !py-2 "
              >
                Approve &amp; close
              </AnimatedButton>
              <AnimatedButton animation={aReject} onClick={() => setReviewRejectOpen(true)} className="btn-secondary !px-4 !py-2 ">
                Reject
              </AnimatedButton>
            </>
          )}
          {canDecideReview && reviewRejectOpen && (
            <div className="flex items-center gap-2">
              <input
                className="field-input !py-2 text-xs"
                placeholder="Reason for rejection…"
                value={reviewRejectComment}
                onChange={(e) => setReviewRejectComment(e.target.value)}
              />
              <AnimatedButton animation={aReopen}
                onClick={() => decideReviewMutation.mutate({ decision: 'rejected', comment: reviewRejectComment.trim() })}
                disabled={!reviewRejectComment.trim() || decideReviewMutation.isPending}
                className="btn-primary !px-4 !py-2 "
              >
                Send back
              </AnimatedButton>
              <button onClick={() => setReviewRejectOpen(false)} className="btn-ghost !px-2 !py-2 ">Cancel</button>
            </div>
          )}
          {decideReviewMutation.isError && <p className="field-error">{apiErrorMessage(decideReviewMutation.error)}</p>}

          {canClose && (
            <AnimatedButton animation={aCheckCircle}
              onClick={() => closeMutation.mutate()}
              disabled={!closingOrgSlot || closeMutation.isPending}
              className="btn-secondary !px-4 !py-2 "
            >
              Close RFI
            </AnimatedButton>
          )}
          {canReopen && (
            <AnimatedButton animation={aReopen} onClick={() => reopenMutation.mutate()} disabled={reopenMutation.isPending} className="btn-secondary !px-4 !py-2 ">
              ↩ Reopen
            </AnimatedButton>
          )}

          <AnimatedButton animation={aDownload} onClick={handleDownloadPdf} disabled={downloading} className="btn-secondary !px-4 !py-2 ml-auto">
            {downloading ? 'Preparing…' : 'Download PDF'}
          </AnimatedButton>
          <AnimatedButton animation={aDownload}
            onClick={handleDownloadXls}
            disabled={xlsDownloading}
            className="btn-secondary !px-4 !py-2 "
            title="Editable spreadsheet, formatted to match the PDF"
          >
            {xlsDownloading ? 'Preparing…' : 'Download XLS'}
          </AnimatedButton>
        </div>
      </div>
    </>
  );
}

// ── Small presentational pieces ─────────────────────────────────────────────

function InfoRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <div className="text-xs text-ink-500">{label}</div>
      <div className={`text-ink-100 font-medium ${mono ? 'font-mono text-xs' : ''}`}>{value}</div>
    </div>
  );
}

function ImpactSummary({
  title, level, legacyBool, amount, currency, days, description, labels = RFI_IMPACT_LEVEL_LABELS,
}: {
  title: string;
  level?: 'no' | 'yes' | 'potential' | 'tbd';
  legacyBool?: boolean;
  amount?: number;
  currency?: string;
  days?: number;
  description?: string;
  // Drawing/Model Updated uses its own field-specific wording (see
  // DRAWING_UPDATE_STATUS_LABELS) for the same 4-state values; defaults
  // to the shared cost/time label set so those two call sites don't need
  // to pass anything.
  labels?: Record<'no' | 'yes' | 'potential' | 'tbd', string>;
}) {
  // Falls back to the legacy boolean when the 4-state level field is absent
  // (RFIs created before this field existed): same precedence rfis.service.ts
  // itself uses server-side.
  const effectiveLevel = level ?? (legacyBool ? 'yes' : 'no');
  const showDetails = effectiveLevel !== 'no';
  return (
    <div>
      <div className="text-xs text-ink-500 mb-2">{title}</div>
      <span className={`badge ${showDetails ? 'bg-warn/15 text-warn' : 'bg-base-600 text-ink-500'}`}>
        {labels[effectiveLevel]}
      </span>
      {showDetails && (
        <div className="mt-2 text-sm text-ink-300 space-y-0">
          {amount != null && <div>{currency ? `${currency} ` : ''}{amount}</div>}
          {days != null && <div>{days} day{days === 1 ? '' : 's'}</div>}
          {description && <p className="text-xs text-ink-500 whitespace-pre-wrap">{description}</p>}
        </div>
      )}
    </div>
  );
}

// Editable counterpart to ImpactSummary, shown instead of it while
// canEditQuery is true. Amount/currency (cost) or days (time) plus a
// description only make sense once the level says there's some impact;
// same "showDetails" gate ImpactSummary already uses for display.
function ImpactEditor({
  title, level, onLevelChange, amount, onAmountChange, currency, onCurrencyChange,
  days, onDaysChange, description, onDescriptionChange, labels = RFI_IMPACT_LEVEL_LABELS,
}: {
  title: string;
  level: RfiImpactLevel;
  onLevelChange: (level: RfiImpactLevel) => void;
  amount?: string;
  onAmountChange?: (value: string) => void;
  currency?: string;
  onCurrencyChange?: (value: string) => void;
  days?: string;
  onDaysChange?: (value: string) => void;
  description: string;
  onDescriptionChange: (value: string) => void;
  labels?: Record<RfiImpactLevel, string>;
}) {
  const showDetails = level !== 'no';
  return (
    <div>
      <div className="text-xs text-ink-500 mb-2">{title}</div>
      <Listbox aria-label="Level"
        className="field-input !py-2 text-xs w-auto"
        value={level}
        onChange={(e) => onLevelChange(e.target.value as RfiImpactLevel)}
      >
        {RFI_IMPACT_LEVELS.map((l) => (
          <option key={l} value={l}>{labels[l]}</option>
        ))}
      </Listbox>
      {showDetails && (
        <div className="mt-2 space-y-2">
          {onAmountChange && (
            <div className="flex gap-2">
              <input
                className="field-input !py-2 text-xs w-20"
                placeholder="Currency"
                value={currency ?? ''}
                onChange={(e) => onCurrencyChange?.(e.target.value)}
              />
              <input
                type="number"
                className="field-input !py-2 text-xs flex-1"
                placeholder="Estimated amount (optional)"
                value={amount ?? ''}
                onChange={(e) => onAmountChange(e.target.value)}
              />
            </div>
          )}
          {onDaysChange && (
            <input
              type="number"
              className="field-input !py-2 text-xs w-full"
              placeholder="Estimated days (optional)"
              value={days ?? ''}
              onChange={(e) => onDaysChange(e.target.value)}
            />
          )}
          <textarea
            className="field-input !py-2 text-xs w-full min-h-[50px]"
            placeholder="Description (optional)"
            value={description}
            onChange={(e) => onDescriptionChange(e.target.value)}
          />
        </div>
      )}
    </div>
  );
}

function StampPanel({
  title, uploadedBy, dateTime, stamp,
}: {
  title: string;
  uploadedBy?: string;
  dateTime?: string;
  stamp: string;
}) {
  return (
    <div className="tick-frame bg-base-900/60 border border-base-600 rounded px-4 py-2">
      <div className="text-xs text-blueprint mb-2 font-medium">{title}</div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs">
        <div>
          <div className="text-ink-500">Uploaded by</div>
          <div className="text-ink-100">{uploadedBy ?? '—'}</div>
        </div>
        <div>
          <div className="text-ink-500">Date-time</div>
          <div className="text-ink-100">{formatDateTime(dateTime)}</div>
        </div>
        <div>
          <div className="text-ink-500">Stamp</div>
          <div className="text-ink-100 font-mono">{stamp}</div>
        </div>
      </div>
    </div>
  );
}

// Five stakeholder slots, per project; live since Phase 4. A slot with no
// configured row (or while the query is loading, or if it errors, e.g. a
// viewer without the 'manage_team' permission this endpoint is gated on)
// simply renders the same placeholder as before; this never blocks or
// errors the rest of the page.
function OrganizationSlotRow({ projectId, canEdit }: { projectId: string; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const organizationsQuery = useQuery({
    queryKey: ['project-organizations', projectId],
    queryFn: () => getOrganizations(projectId),
    enabled: Boolean(projectId),
    retry: false,
  });
  const bySlot = new Map((organizationsQuery.data ?? []).map((o) => [o.slot, o]));

  // Inline shortcut for the same upload ManageMembersModal's organizations
  // section offers; lets whoever is already looking at the RFI header fix a
  // missing/wrong logo without leaving the page. Full name/reference/contact
  // editing still lives only in ManageMembersModal.
  const logoMutation = useMutation({
    mutationFn: ({ slot, file }: { slot: ProjectOrganizationSlot; file: File }) =>
      uploadOrganizationLogo(projectId, slot, file),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['project-organizations', projectId] });
    },
  });

  // Five "No logo" placeholders tell a reader nothing, so an unconfigured
  // strip only shows to someone who can fill it in.
  const configured = PROJECT_ORGANIZATION_SLOTS.some((slot) => bySlot.get(slot)?.logoUrl || bySlot.get(slot)?.name);
  if (!configured && !canEdit) return null;

  return (
    <MobileFold title="Project organizations" summary={configured ? undefined : 'No logos added yet'}>
    <section className="panel tick-frame p-4">
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-4">
        {PROJECT_ORGANIZATION_SLOTS.map((slot) => {
          const org = bySlot.get(slot);
          const isUploading = logoMutation.isPending && logoMutation.variables?.slot === slot;
          return (
            <div key={slot} className="flex flex-col items-center gap-2 text-center">
              {org?.logoUrl ? (
                <img
                  src={org.logoUrl}
                  alt={org.name ?? PROJECT_ORGANIZATION_SLOT_LABELS[slot]}
                  loading="lazy"
                  className="w-14 h-14 object-contain rounded border border-base-600 bg-base-950"
                />
              ) : (
                <div className="w-14 h-14 rounded border border-dashed border-base-600 bg-base-900/60 flex items-center justify-center text-ink-500 text-xs">
                  No logo
                </div>
              )}
              <div className="text-xs text-ink-500 font-medium">{PROJECT_ORGANIZATION_SLOT_LABELS[slot]}</div>
              {org?.name && <div className="text-xs text-ink-100 truncate max-w-full">{org.name}</div>}
              {canEdit && (
                <label className="text-xs text-blueprint hover:text-blueprint-hover cursor-pointer">
                  {isUploading ? 'Uploading…' : org?.logoUrl ? 'Change logo' : 'Upload logo'}
                  <input
                    type="file"
                    accept="image/jpeg,image/png"
                    className="hidden"
                    disabled={logoMutation.isPending}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) logoMutation.mutate({ slot, file });
                      e.target.value = '';
                    }}
                  />
                </label>
              )}
            </div>
          );
        })}
      </div>
      {logoMutation.isError && <p className="field-error mt-2">{apiErrorMessage(logoMutation.error)}</p>}
    </section>
    </MobileFold>
  );
}

function AttachmentSection({
  projectId, rfiId, kind, attachments, canUpload, onChanged,
}: {
  projectId: string;
  rfiId: string;
  kind: RfiAttachmentKind;
  attachments: RfiAttachment[];
  canUpload: boolean;
  onChanged: () => void;
}) {
  const [documentType, setDocumentType] = useState<RfiDocumentType>('other');

  const uploadMutation = useMutation({
    mutationFn: (file: File) => uploadRfiAttachment(projectId, rfiId, file, { kind, documentType }),
    onSuccess: onChanged,
  });

  const deleteMutation = useMutation({
    mutationFn: (attachmentId: string) => deleteRfiAttachment(projectId, rfiId, attachmentId),
    onSuccess: onChanged,
  });

  return (
    <div>
      <div className="field-label mb-2">{kind === 'query' ? 'Query attachments' : 'Response attachments'}</div>
      {attachments.length === 0 && <p className="text-xs text-ink-500 mb-2">No files attached yet.</p>}
      {attachments.length > 0 && (
        <div className="overflow-x-auto mb-2" tabIndex={0}>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-ink-500 border-b border-base-600">
                <th className="py-2 pr-4 font-medium">File</th>
                <th className="py-2 pr-4 font-medium">Document type</th>
                <th className="py-2 pr-4 font-medium">Revision</th>
                <th className="py-2 pr-4 font-medium">Uploaded by</th>
                <th className="py-2 pr-4 font-medium">Date</th>
                <th className="py-2 pr-4 font-medium" />
              </tr>
            </thead>
            <tbody>
              {attachments.map((a) => (
                <tr key={a.id} className="border-b border-base-700/60 last:border-0">
                  <td className="py-2 pr-4">
                    {a.attachmentReadUrl ? (
                      <a href={a.attachmentReadUrl} target="_blank" rel="noreferrer" className="text-blueprint hover:text-blueprint-hover underline">
                        {a.filename}
                      </a>
                    ) : (
                      <span className="text-ink-300">{a.filename}</span>
                    )}
                    <span className="text-ink-500"> ({formatBytes(Number(a.sizeBytes))})</span>
                  </td>
                  <td className="py-2 pr-4 text-ink-300">
                    {a.documentType ? RFI_DOCUMENT_TYPE_LABELS[a.documentType] : '—'}
                    {a.documentType === 'other' && a.documentTypeOther ? ` (${a.documentTypeOther})` : ''}
                  </td>
                  <td className="py-2 pr-4 text-ink-300">{a.revision ?? '—'}</td>
                  <td className="py-2 pr-4 text-ink-300">{a.uploadedByName ?? '—'}</td>
                  <td className="py-2 pr-4 text-ink-300">{formatDateTime(a.uploadedAt)}</td>
                  <td className="py-2 text-right">
                    {canUpload && (
                      <button onClick={() => deleteMutation.mutate(a.id)} disabled={deleteMutation.isPending} className="text-danger hover:text-danger/80" title="Remove">
                        ✕
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {uploadMutation.isError && <p className="field-error">{apiErrorMessage(uploadMutation.error)}</p>}
      {canUpload && (
        <div className="flex items-center gap-2">
          <Listbox aria-label="Document type" className="field-input w-auto !py-2 text-xs" value={documentType} onChange={(e) => setDocumentType(e.target.value as RfiDocumentType)}>
            {RFI_DOCUMENT_TYPES.map((t) => (
              <option key={t} value={t}>{RFI_DOCUMENT_TYPE_LABELS[t]}</option>
            ))}
          </Listbox>
          <WithAnimatedIcon animation={aPaperclip} interaction="hover-replay">
            {(ev, icon) => (
          <label {...ev} className="btn-secondary !px-4 !py-2 cursor-pointer">
            {icon}
            {uploadMutation.isPending ? 'Uploading…' : 'Upload document'}
            <input
              type="file"
              className="hidden"
              disabled={uploadMutation.isPending}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) uploadMutation.mutate(file);
                e.target.value = '';
              }}
            />
          </label>
            )}
          </WithAnimatedIcon>
          <TakePhotoButton
            className="btn-secondary !px-4 !py-2"
            disabled={uploadMutation.isPending}
            onPhoto={(file) => uploadMutation.mutate(file)}
          />
        </div>
      )}
    </div>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function BackIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
