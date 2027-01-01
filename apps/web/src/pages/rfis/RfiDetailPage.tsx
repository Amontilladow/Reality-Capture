import { confirmDialog } from '../../store/confirm.store';
import { useEffect, useState } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../../components/layout/PageHeader';
import { SaveButton } from '../../components/workspace/SaveButton';
import { AnimatedButton } from '../../components/ui/AnimatedIcon';
import aMail from 'react-useanimations/lib/mail';
import aTrash from 'react-useanimations/lib/trash2';
import aSave from 'react-useanimations/lib/save';
import { EmailComposerModal } from '../../components/email/EmailComposerModal';
import { EmailHistoryList } from '../../components/email/EmailHistoryList';
import { RichTextEditor } from '../../components/ui/RichTextEditor';
import { InlineRiskAssessment } from '../../components/risk/RiskIntelligenceSection';
import { getRfi, updateRfi, respondToRfi, getRfiAttachments, deleteRfi } from '../../lib/api/rfis.api';
import { RfiExternalAccessPanel } from '../../components/rfis/RfiExternalAccessPanel';
import { getProject, getMembers, getPermissionGrants, getOrganizations } from '../../lib/api/projects.api';
import { apiErrorMessage } from '../../lib/api/client';
import { useAuthStore } from '../../store/auth.store';
import { MobileFold } from '../../components/ui/MobileFold';
import { useRfiImpactDraft, rfiImpactDraftToPayload } from '../../lib/rfi-impact-draft';
import { ChevronLeftIcon } from '../../components/ui/icons';
import { StampPanel } from './detail/RfiDetailFields';
import { OrganizationSlotRow } from './detail/OrganizationSlotRow';
import { AttachmentSection } from './detail/AttachmentSection';
import { rfiPermissions } from './detail/rfi-permissions';
import { CorrectRfiModal } from './detail/CorrectRfiModal';
import { RfiActionBar } from './detail/RfiActionBar';
import { RfiCommentsSection } from './detail/RfiCommentsSection';
import { RfiAuditTrail } from './detail/RfiAuditTrail';
import { RfiNoticeLetterSection } from './detail/RfiNoticeLetterSection';
import { RfiStatusStrip } from './detail/RfiStatusStrip';
import { RfiInformationSection } from './detail/RfiInformationSection';
import { projectKeys, rfiKeys, auditKeys } from '../../lib/query-keys';
import { useProjectAccess } from '../../lib/hooks/use-project-access';

export default function RfiDetailPage() {
  const { projectId, rfiId } = useParams<{ projectId: string; rfiId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((s) => s.user);

  const [answerDraft, setAnswerDraft] = useState('');
  const [composeEmailOpen, setComposeEmailOpen] = useState(false);
  const [correctOpen, setCorrectOpen] = useState(false);

  const rfiQuery = useQuery({
    queryKey: ['rfi', projectId, rfiId],
    queryFn: () => getRfi(projectId!, rfiId!),
    enabled: Boolean(projectId && rfiId),
  });

  const projectQuery = useQuery({
    queryKey: projectKeys.detail(projectId),
    queryFn: () => getProject(projectId!),
    enabled: Boolean(projectId),
  });

  // Same query keys ManageMembersModal already uses for these two; an RFI
  // page opened from a project a user is already a member of very likely
  // hits a warm cache instead of firing new requests.
  const membersQuery = useQuery({
    queryKey: projectKeys.members(projectId),
    queryFn: () => getMembers(projectId!),
    enabled: Boolean(projectId),
  });
  const grantsQuery = useQuery({
    queryKey: projectKeys.permissionGrants(projectId),
    queryFn: () => getPermissionGrants(projectId!),
    enabled: Boolean(projectId),
  });

  const attachmentsQuery = useQuery({
    queryKey: ['rfi-attachments', projectId, rfiId],
    queryFn: () => getRfiAttachments(projectId!, rfiId!),
    enabled: Boolean(projectId && rfiId),
  });

  // Same queryKey as OrganizationSlotRow, so both share one cached fetch;
  // the external-access panel needs the organizations too.
  const organizationsQuery = useQuery({
    queryKey: projectKeys.organizations(projectId),
    queryFn: () => getOrganizations(projectId!),
    enabled: Boolean(projectId),
    retry: false,
  });

  const rfi = rfiQuery.data;
  const { draft, setField } = useRfiImpactDraft(rfi);

  useEffect(() => {
    if (rfi) {
      setAnswerDraft(rfi.answer ?? '');
    }
  }, [rfi]);

  function invalidateAll() {
    queryClient.invalidateQueries({ queryKey: ['rfi', projectId, rfiId] });
    queryClient.invalidateQueries({ queryKey: rfiKeys.all(projectId) });
    queryClient.invalidateQueries({ queryKey: rfiKeys.summary(projectId) });
    // Every workflow transition writes an audit_log row; keep the audit
    // trail panel in sync without requiring a manual page reload.
    queryClient.invalidateQueries({ queryKey: auditKeys.rfiDetail(projectId) });
  }

  // Saves the whole editable pre-response record in one PATCH (question
  // plus cost/time impact) rather than a separate mutation per field.
  // Triggered from both the RFI Information and Query section "Save"
  // buttons; either one saves everything, since both live under the same
  // canEditQuery gate and there's no reason to force two separate saves
  // for what's conceptually one editable record.
  const can = useProjectAccess(projectId);
  const saveDraftMutation = useMutation({
    mutationFn: () => updateRfi(projectId!, rfiId!, rfiImpactDraftToPayload(draft)),
    onSuccess: invalidateAll,
  });

  const respondMutation = useMutation({
    mutationFn: () => respondToRfi(projectId!, rfiId!, answerDraft),
    onSuccess: invalidateAll,
  });

  const deleteRfiMutation = useMutation({
    mutationFn: () => deleteRfi(projectId!, rfiId!),
    onSuccess: () => {
      navigate(`/projects/${projectId}/rfis/${rfi?.raisedByOrganizationSlot === 'subcontractor' ? 'subcontractor' : 'main'}`);
    },
  });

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

  // What the status and the record allow, narrowed to what the server will accept from this user.
  const allowed = rfiPermissions({ rfi, user: currentUser, members: membersQuery.data ?? [], grants: grantsQuery.data ?? [] });
  const { isSubcontractor } = allowed;
  const canManageRfis = allowed.canManageRfis && can.rfisRespond;
  const canDeleteRfi = can.rfisDelete;
  const canManageOrganizations = can.teamManage;
  const canEditQuery = allowed.canEditQuery && can.rfisEdit;
  const canSubmit = allowed.canSubmit && can.rfisEdit;
  const canRequestClarification = allowed.canRequestClarification && can.rfisRespond;
  const canRespond = allowed.canRespond && can.rfisRespond;
  const canClose = allowed.canClose && can.rfisClose;
  const canSubmitForReview = allowed.canSubmitForReview && can.rfisReview;
  const canDecideReview = allowed.canDecideReview && can.rfisReview;
  const canManageExternalAccess = allowed.canManageExternalAccess && can.rfisRespond;

  const queryAttachments = (attachmentsQuery.data ?? []).filter((a) => (a.kind ?? 'query') === 'query');
  const responseAttachments = (attachmentsQuery.data ?? []).filter((a) => a.kind === 'response');

  return (
    <>
      <PageHeader
        eyebrow={projectQuery.data?.name ?? 'Project'}
        title={rfi.rfiNumber ?? 'RFI'}
        actions={
          <>
            <SaveButton itemType="rfi" itemId={rfi.id} />
            {canManageRfis && (
              <button type="button" className="btn-secondary" onClick={() => setCorrectOpen(true)}>Correct details</button>
            )}
            {can.emailSend && (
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
              <ChevronLeftIcon className="w-3.5 h-3.5" /> Back to RFIs
            </Link>
          </>
        }
      />
      {deleteRfiMutation.isError && (
        <div className="px-6 pt-4 text-xs text-danger">{apiErrorMessage(deleteRfiMutation.error)}</div>
      )}

      {correctOpen && <CorrectRfiModal projectId={projectId} rfi={rfi} onClose={() => setCorrectOpen(false)} onSaved={invalidateAll} />}

      {projectId && (
        <EmailComposerModal
          open={composeEmailOpen}
          onClose={() => setComposeEmailOpen(false)}
          projectId={projectId}
          prefill={{ subject: `${rfi.rfiNumber ?? ''}: ${rfi.subject}`.trim(), relatedRecordType: 'rfi', relatedRecordId: rfi.id }}
        />
      )}

      <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6">
        <RfiStatusStrip projectId={projectId} rfi={rfi} canEditQuery={canEditQuery} canManageRfis={canManageRfis} onChanged={invalidateAll} />

        {/* Two columns on wide screens: the conversation (query, comments,
            response, audit) on the left, the record's facts on the right.
            Phones keep the original order: facts first, then the conversation. */}
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_26rem] items-start">
          <aside aria-label="RFI facts" className="space-y-6 min-w-0 xl:col-start-2 xl:row-start-1">
            {(rfi.costImpactLevel !== 'no' || rfi.timeImpactLevel !== 'no') && <RfiNoticeLetterSection
              projectId={projectId!}
              rfi={rfi}
              project={projectQuery.data}
              members={membersQuery.data ?? []}
              canWrite={canManageRfis}
            />}
            <RfiInformationSection
              rfi={rfi}
              draft={draft}
              setField={setField}
              members={membersQuery.data ?? []}
              canEdit={canEditQuery}
              onSave={() => saveDraftMutation.mutate()}
              saving={saveDraftMutation.isPending}
            />
            {rfi.costImpactLevel === 'no' && rfi.timeImpactLevel === 'no' && <RfiNoticeLetterSection
              projectId={projectId!}
              rfi={rfi}
              project={projectQuery.data}
              members={membersQuery.data ?? []}
              canWrite={canManageRfis}
            />}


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
                value={draft.question}
                onChange={(value) => setField('question', value)}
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

            <RfiCommentsSection projectId={projectId} rfiId={rfiId} />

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
              <RfiExternalAccessPanel projectId={projectId!} rfiId={rfiId!} organizations={organizationsQuery.data ?? []} />
              </MobileFold>
            )}

            <RfiAuditTrail projectId={projectId} rfiId={rfiId} />
          </div>
        </div>

        <RfiActionBar
          projectId={projectId}
          rfi={rfi}
          permissions={{ canSubmit, canRequestClarification, canRespond, canClose, canSubmitForReview, canDecideReview }}
          answerDraft={answerDraft}
          onRespond={() => respondMutation.mutate()}
          respondPending={respondMutation.isPending}
          onChanged={invalidateAll}
        />
      </div>
    </>
  );
}

