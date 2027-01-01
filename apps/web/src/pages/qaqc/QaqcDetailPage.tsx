import aPaperclip from 'react-useanimations/lib/paperclip';
import aCamera from 'react-useanimations/lib/camera';
import aSend from 'react-useanimations/lib/send';
import aCheckCircle from 'react-useanimations/lib/checkCircle';
import aReject from 'react-useanimations/lib/xOctagon';
import aReopen from 'react-useanimations/lib/rotateCcw';
import { AnimatedButton, AnimatedLabel } from '../../components/ui/AnimatedIcon';
import aTrash from 'react-useanimations/lib/trash2';
import aDownload from 'react-useanimations/lib/download';
import { confirmDialog } from '../../store/confirm.store';
import { useState } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RFI_DISCIPLINE_LABELS, RFI_DOCUMENT_TYPES, RFI_DOCUMENT_TYPE_LABELS, type RfiDocumentType } from '@engineeringos/types';
import { PageHeader } from '../../components/layout/PageHeader';
import { SaveButton } from '../../components/workspace/SaveButton';
import { InlineRiskAssessment } from '../../components/risk/RiskIntelligenceSection';
import {
  getQaqcRecord, respondToQaqcRecord, confirmQaqcRecord,
  getQaqcAttachments, uploadQaqcAttachment, deleteQaqcAttachment, deleteQaqcRecord,
  getQaqcCaptures, linkQaqcCapture,
  type QaqcAttachment, type QaqcAttachmentKind, type QaqcRecordType, type QaqcLinkedCapture,
} from '../../lib/api/qaqc-records.api';
import { uploadCapture } from '../../lib/api/captures.api';
import { getProject } from '../../lib/api/projects.api';
import {
  QAQC_STATUS_LABELS, QAQC_PRIORITY_LABELS, QAQC_RECORD_TYPE_SHORT_LABELS, QAQC_ISSUE_ROLES_BY_TYPE, QAQC_RESPOND_ROLES_BY_TYPE, QAQC_CONFIRM_ROLES_BY_TYPE,
  QAQC_STATUS_TONE, QAQC_PRIORITY_TONE, formatDate, formatDateTime,
} from '../../lib/constants/qaqc-constants';
import { StatusBadge } from '../../components/ui/Badge';
import { apiErrorMessage, apiDownload } from '../../lib/api/client';
import { useAuthStore } from '../../store/auth.store';
import { Listbox } from '../../components/ui/Listbox';
import { TakePhotoButton } from '../../components/ui/TakePhotoButton';
import { formatBytes } from '../../lib/format';
import { FileAttachmentLink } from '../../components/file-viewer/FileAttachmentLink';
import { projectKeys, qaqcKeys } from '../../lib/query-keys';
import { useProjectAccess } from '../../lib/hooks/use-project-access';

export default function QaqcDetailPage() {
  const { projectId, recordType, id } = useParams<{ projectId: string; recordType: QaqcRecordType; id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((s) => s.user);
  // Mirrors the backend's DELETE_ROLES (qaqc.controller.ts): only an admin
  // can delete the record itself, unlike the issue/respond/confirm workflow.
  const canDelete = currentUser?.companyRole === 'company_admin' || currentUser?.companyRole === 'super_admin';
  const [responseDraft, setResponseDraft] = useState('');
  const [confirmComment, setConfirmComment] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  const [downloading, setDownloading] = useState(false);

  const projectQuery = useQuery({
    queryKey: projectKeys.detail(projectId),
    queryFn: () => getProject(projectId!),
    enabled: Boolean(projectId),
  });

  const recordQuery = useQuery({
    queryKey: ['qaqc-record', projectId, id],
    queryFn: () => getQaqcRecord(projectId!, id!),
    enabled: Boolean(projectId && id),
  });

  const attachmentsQuery = useQuery({
    queryKey: ['qaqc-attachments', projectId, id],
    queryFn: () => getQaqcAttachments(projectId!, id!),
    enabled: Boolean(projectId && id),
  });

  const capturesQuery = useQuery({
    queryKey: ['qaqc-captures', projectId, id],
    queryFn: () => getQaqcCaptures(projectId!, id!),
    enabled: Boolean(projectId && id),
  });

  function invalidateAll() {
    queryClient.invalidateQueries({ queryKey: ['qaqc-record', projectId, id] });
    queryClient.invalidateQueries({ queryKey: qaqcKeys.all(projectId) });
    queryClient.invalidateQueries({ queryKey: qaqcKeys.summary(projectId) });
  }

  // Step 1: respond; open/reopened -> pending_confirmation. Does NOT
  // close the record; see confirmMutation below for the step that does.
  const respondMutation = useMutation({
    mutationFn: () => respondToQaqcRecord(projectId!, id!, responseDraft.trim()),
    onSuccess: () => {
      setResponseDraft('');
      invalidateAll();
    },
  });

  // Step 2: confirm; QAQC-in-charge only. 'confirmed' -> closed
  // (terminal). 'rejected' -> reopened (comment required).
  const confirmMutation = useMutation({
    mutationFn: (decision: 'confirmed' | 'rejected') => confirmQaqcRecord(projectId!, id!, decision, confirmComment.trim() || undefined),
    onSuccess: () => {
      setConfirmComment('');
      setRejecting(false);
      invalidateAll();
    },
  });

  const deleteRecordMutation = useMutation({
    mutationFn: () => deleteQaqcRecord(projectId!, id!),
    onSuccess: () => navigate(`/projects/${projectId}/qaqc/${recordType}`),
  });

  async function handleDownloadPdf() {
    if (!record) return;
    setDownloadError('');
    setDownloading(true);
    try {
      await apiDownload(`/projects/${projectId}/qaqc/${id}/pdf`, `${record.recordNumber ?? record.id}.pdf`);
    } catch (err) {
      setDownloadError(apiErrorMessage(err));
    } finally {
      setDownloading(false);
    }
  }

  const can = useProjectAccess(projectId);
  if (!projectId || !recordType || !id) return null;

  const record = recordQuery.data;
  const shortLabel = QAQC_RECORD_TYPE_SHORT_LABELS[recordType];

  if (recordQuery.isLoading) {
    return (
      <>
        <PageHeader eyebrow={projectQuery.data?.name ?? 'Project'} title={shortLabel} />
        <div className="p-4 sm:p-6 text-sm text-ink-500">Loading…</div>
      </>
    );
  }

  if (!record) {
    return (
      <>
        <PageHeader eyebrow={projectQuery.data?.name ?? 'Project'} title={shortLabel} />
        <div className="p-4 sm:p-6 text-sm text-danger">{shortLabel} not found.</div>
      </>
    );
  }

  // Client-side visual gating only: QaqcService's per-type role check
  // (ISSUE_ROLES_BY_TYPE/RESPOND_ROLES_BY_TYPE) is the real enforcement.
  // NCR/SOR and WIR/MIR swap issuer/responder roles; construction
  // responds to NCR/SOR, QAQC responds to WIR/MIR (a WIR/MIR is the
  // construction team's own inspection request): so this keys off the
  // record's own recordType, not a fixed list. Confirm never swaps:
  // QAQC-in-charge confirms every type, a deliberately narrower gate than
  // respond; the whole point of the two-step close.
  const canRespond = can.qaqcRespond && Boolean(
    (record.status === 'open' || record.status === 'reopened') &&
    currentUser?.companyRole && QAQC_RESPOND_ROLES_BY_TYPE[record.recordType].includes(currentUser.companyRole),
  );
  const canConfirm = can.qaqcRespond && Boolean(
    record.status === 'pending_confirmation' &&
    currentUser?.companyRole && QAQC_CONFIRM_ROLES_BY_TYPE[record.recordType].includes(currentUser.companyRole),
  );
  // Attaching a missed photo/document is a narrower ask than editing the
  // record's substantive fields, and the backend never gated addAttachment/
  // linkCapture on status in the first place; these two stay role-only
  // (never status-gated) so the issuer/responder can still attach evidence
  // they forgot, even after the record moved on (including past closed).
  // The confirm step itself, and the response/description text, stay
  // exactly as status-gated as before; only "attach what I forgot" opens up.
  const canUploadIssueEvidence = can.qaqcWrite && Boolean(
    currentUser?.companyRole && QAQC_ISSUE_ROLES_BY_TYPE[record.recordType].includes(currentUser.companyRole),
  );
  const canUploadResponseEvidence = can.qaqcRespond && Boolean(
    currentUser?.companyRole && QAQC_RESPOND_ROLES_BY_TYPE[record.recordType].includes(currentUser.companyRole),
  );

  const issueAttachments = (attachmentsQuery.data ?? []).filter((a) => (a.kind ?? 'issue') === 'issue');
  const responseAttachments = (attachmentsQuery.data ?? []).filter((a) => a.kind === 'response');
  const issueCaptures = (capturesQuery.data ?? []).filter((c) => (c.kind ?? 'issue') === 'issue');
  const responseCaptures = (capturesQuery.data ?? []).filter((c) => c.kind === 'response');

  return (
    <>
      <PageHeader
        eyebrow={projectQuery.data?.name ?? 'Project'}
        title={record.recordNumber ?? shortLabel}
        actions={
          <>
            <SaveButton itemType="qaqc" itemId={record.id} />
            {canDelete && (
              <AnimatedButton animation={aTrash} interaction="hover"
                onClick={async () => { if (await confirmDialog(`Delete this ${shortLabel}? This cannot be undone.`)) deleteRecordMutation.mutate(); }}
                disabled={deleteRecordMutation.isPending}
                className="btn-secondary !text-danger"
              >
                {deleteRecordMutation.isPending ? 'Deleting…' : 'Delete'}
              </AnimatedButton>
            )}
            <Link to={`/projects/${projectId}/qaqc/${recordType}`} className="btn-ghost !px-2 !py-2 ">
              Back to {shortLabel}s
            </Link>
          </>
        }
      />
      {deleteRecordMutation.isError && (
        <div className="px-6 pt-4 text-xs text-danger">{apiErrorMessage(deleteRecordMutation.error)}</div>
      )}

      <div className="p-4 sm:p-6 max-w-5xl mx-auto space-y-6">
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight text-ink-100 mb-4 max-w-3xl">{record.subject}</h2>
          <div className="flex items-center gap-2 flex-wrap">
            <StatusBadge tone={QAQC_STATUS_TONE[record.status]} label={QAQC_STATUS_LABELS[record.status]} />
            <StatusBadge tone={QAQC_PRIORITY_TONE[record.priority]} label={QAQC_PRIORITY_LABELS[record.priority]} />
            {record.discipline && (
              <span className="badge bg-base-700 text-ink-500">
                {RFI_DISCIPLINE_LABELS[record.discipline]}
                {record.discipline === 'other' && record.disciplineOther ? ` (${record.disciplineOther})` : ''}
              </span>
            )}
          </div>
          {record.status === 'closed' && record.confirmedAt && (
            <p className="text-xs text-ink-500 mt-2">
              Confirmed closed by {record.confirmedByName ?? 'Unknown'} on {formatDateTime(record.confirmedAt)}
            </p>
          )}
          {record.status === 'reopened' && (
            <p className="text-xs text-warn mt-2">
              Reopened by QAQC{record.confirmationComment ? `: ${record.confirmationComment}` : ''}
            </p>
          )}
          {record.status === 'pending_confirmation' && record.respondedAt && (
            <p className="text-xs text-ink-500 mt-2">
              Responded by {record.respondedByName ?? 'Unknown'} on {formatDateTime(record.respondedAt)}, awaiting QAQC confirmation
            </p>
          )}
        </div>

        <section className="panel tick-frame p-6">
          <div className="field-label mb-4">{shortLabel} Information</div>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-x-6 gap-y-4 text-sm">
            <InfoRow label="Number" value={record.recordNumber ?? '—'} mono />
            <InfoRow label="Issued by" value={record.issuedByName ?? '—'} />
            <InfoRow label="Assigned to" value={record.assignedToName ?? 'Unassigned'} />
            <InfoRow label="Due date" value={formatDate(record.dueDate)} />
            <InfoRow label="Location" value={record.locationName ?? '—'} />
            <InfoRow label="Created" value={formatDateTime(record.createdAt)} />
          </div>
        </section>

        {/* Description + issue-time evidence. The two attachment affordances
            are primarily filled in on the create form (§4), but stay open
            here too (role-gated, not status-gated) so the issuer can still
            attach something they forgot; even after the record closed. */}
        <section className="panel tick-frame p-6 space-y-4">
          <div className="field-label">Description</div>
          <p className="text-sm text-ink-100 whitespace-pre-wrap">{record.description}</p>
          <CaptureSection projectId={projectId} qaqcId={id} kind="issue" captures={issueCaptures} canUpload={canUploadIssueEvidence} onChanged={() => queryClient.invalidateQueries({ queryKey: ['qaqc-captures', projectId, id] })} />
          <AttachmentSection
            projectId={projectId}
            qaqcId={id}
            kind="issue"
            attachments={issueAttachments}
            canUpload={canUploadIssueEvidence}
            onChanged={() => queryClient.invalidateQueries({ queryKey: ['qaqc-attachments', projectId, id] })}
          />
        </section>

        {/* Response: step 1 of the two-step close. Both attachment
            affordances again here, writing kind: 'response', exactly
            mirroring RFI's query-time/response-time attachment split. */}
        <section className="panel tick-frame p-6 space-y-4">
          <div className="field-label">Response</div>
          {record.response && (
            <p className="text-sm text-ink-100 whitespace-pre-wrap">{record.response}</p>
          )}
          {canRespond && (
            <>
              <textarea
                className="field-input min-h-[96px]"
                placeholder={record.status === 'reopened' ? 'Write a new response…' : 'Write the response…'}
                value={responseDraft}
                onChange={(e) => setResponseDraft(e.target.value)}
              />
              {respondMutation.isError && <p className="field-error">{apiErrorMessage(respondMutation.error)}</p>}
              <AnimatedButton
                animation={aSend}
                onClick={() => respondMutation.mutate()}
                disabled={!responseDraft.trim() || respondMutation.isPending}
                className="btn-primary !px-4 !py-2 "
              >
                {respondMutation.isPending ? 'Submitting…' : 'Submit response'}
              </AnimatedButton>
            </>
          )}
          {!record.response && !canRespond && (
            <p className="text-sm text-ink-500">No response yet.</p>
          )}

          <CaptureSection
            projectId={projectId}
            qaqcId={id}
            kind="response"
            captures={responseCaptures}
            canUpload={canUploadResponseEvidence}
            onChanged={() => queryClient.invalidateQueries({ queryKey: ['qaqc-captures', projectId, id] })}
          />
          <AttachmentSection
            projectId={projectId}
            qaqcId={id}
            kind="response"
            attachments={responseAttachments}
            canUpload={canUploadResponseEvidence}
            onChanged={() => queryClient.invalidateQueries({ queryKey: ['qaqc-attachments', projectId, id] })}
          />
        </section>

        {/* QAQC Confirmation: step 2, deliberately separate section with
            its own, narrower role gate. No attachment affordance of its
            own (§4): just the confirm/reject decision and comment. */}
        {(canConfirm || record.status === 'pending_confirmation') && (
          <section className="panel tick-frame p-6 space-y-4">
            <div className="field-label">QAQC confirmation</div>
            {canConfirm ? (
              <>
                <p className="text-xs text-ink-500">
                  Confirm that the response above resolves this {shortLabel}, or reject it and send it back for another response.
                </p>
                {rejecting && (
                  <textarea
                    className="field-input min-h-[72px]"
                    placeholder="Reason for rejecting (required)…"
                    value={confirmComment}
                    onChange={(e) => setConfirmComment(e.target.value)}
                  />
                )}
                {confirmMutation.isError && <p className="field-error">{apiErrorMessage(confirmMutation.error)}</p>}
                <div className="flex gap-2">
                  {!rejecting && (
                    <>
                      <AnimatedButton
                        animation={aCheckCircle}
                        onClick={() => confirmMutation.mutate('confirmed')}
                        disabled={confirmMutation.isPending}
                        className="btn-primary !px-4 !py-2 "
                      >
                        {confirmMutation.isPending ? 'Confirming…' : `Confirm & close ${shortLabel}`}
                      </AnimatedButton>
                      <AnimatedButton animation={aReject} onClick={() => setRejecting(true)} className="btn-secondary !px-4 !py-2 ">
                        Reject
                      </AnimatedButton>
                    </>
                  )}
                  {rejecting && (
                    <>
                      <AnimatedButton
                        animation={aReopen}
                        onClick={() => confirmMutation.mutate('rejected')}
                        disabled={!confirmComment.trim() || confirmMutation.isPending}
                        className="btn-primary !px-4 !py-2 "
                      >
                        {confirmMutation.isPending ? 'Sending back…' : 'Send back (reopen)'}
                      </AnimatedButton>
                      <button onClick={() => { setRejecting(false); setConfirmComment(''); }} className="btn-ghost !px-2 !py-2 ">
                        Cancel
                      </button>
                    </>
                  )}
                </div>
              </>
            ) : (
              <p className="text-sm text-ink-500">Awaiting confirmation from QAQC.</p>
            )}
          </section>
        )}

        {/* Human Risk Assessment: only NCR feeds the Risk Engine (see
            risk.service.ts's RISK_WORTHY_NODE_TYPES); SOR/WIR/MIR never get
            a Risk at all, so this section doesn't apply to them. Lets
            whoever's looking at this NCR set/override the Probability x
            Impact assessment directly, same widget already embedded on
            Issue/RFI/Snag/Submittal detail pages. */}
        {record.recordType === 'ncr' && (
          <section className="panel tick-frame p-6">
            <InlineRiskAssessment projectId={projectId} nodeType="ncr" entityId={id} />
          </section>
        )}

        {downloadError && <p className="field-error">{downloadError}</p>}

        <div className="flex flex-wrap gap-2 pt-2 border-t border-base-600">
          <AnimatedButton animation={aDownload} onClick={handleDownloadPdf} disabled={downloading} className="btn-secondary !px-4 !py-2 ml-auto">
            {downloading ? 'Preparing…' : 'Download PDF'}
          </AnimatedButton>
        </div>
      </div>
    </>
  );
}

function InfoRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <div className="text-xs text-ink-500">{label}</div>
      <div className={`text-ink-100 font-medium ${mono ? 'font-mono text-xs' : ''}`}>{value}</div>
    </div>
  );
}

// "+ Add document"; generic typed attachment affordance. Distinct from
// CaptureSection below (the "+ Add photo" affordance): per the brief's
// §4, these are two different, already-established patterns in this app,
// not one generic uploader.
function AttachmentSection({
  projectId, qaqcId, kind, attachments, canUpload, onChanged,
}: {
  projectId: string;
  qaqcId: string;
  kind: QaqcAttachmentKind;
  attachments: QaqcAttachment[];
  canUpload: boolean;
  onChanged: () => void;
}) {
  const [documentType, setDocumentType] = useState<RfiDocumentType>('other');

  const uploadMutation = useMutation({
    mutationFn: (file: File) => uploadQaqcAttachment(projectId, qaqcId, file, { kind, documentType }),
    onSuccess: onChanged,
  });

  const deleteMutation = useMutation({
    mutationFn: (attachmentId: string) => deleteQaqcAttachment(projectId, qaqcId, attachmentId),
    onSuccess: onChanged,
  });

  return (
    <div>
      <div className="field-label mb-2">{kind === 'issue' ? 'Issue documents' : 'Response documents'}</div>
      {attachments.length === 0 && <p className="text-xs text-ink-500 mb-2">No documents attached yet.</p>}
      {attachments.length > 0 && (
        <div className="overflow-x-auto mb-2" tabIndex={0}>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-ink-500 border-b border-base-600">
                <th className="py-2 pr-4 font-medium">File</th>
                <th className="py-2 pr-4 font-medium">Type</th>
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
                      <FileAttachmentLink url={a.attachmentReadUrl} name={a.filename} className="text-blueprint hover:text-blueprint-hover underline">
                        {a.filename}
                      </FileAttachmentLink>
                    ) : (
                      <span className="text-ink-300">{a.filename}</span>
                    )}
                    <span className="text-ink-500"> ({formatBytes(Number(a.sizeBytes))})</span>
                  </td>
                  <td className="py-2 pr-4 text-ink-300">{a.documentType ? RFI_DOCUMENT_TYPE_LABELS[a.documentType] : '—'}</td>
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
          <AnimatedLabel animation={aPaperclip} className="btn-secondary !px-4 !py-2 cursor-pointer inline-flex">
            Add document
            <input
              type="file"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) uploadMutation.mutate(file);
                e.target.value = '';
              }}
            />
          </AnimatedLabel>
          <TakePhotoButton className="btn-secondary !px-4 !py-2 inline-flex" onPhoto={(file) => uploadMutation.mutate(file)} />
        </div>
      )}
    </div>
  );
}

// "+ Add photo"; links an already-uploaded Capture, mirroring
// IssueFormModal's quick-photo pattern. Distinct from AttachmentSection
// above.
function CaptureSection({
  projectId, qaqcId, kind, captures, canUpload, onChanged,
}: {
  projectId: string;
  qaqcId: string;
  kind: QaqcAttachmentKind;
  captures: QaqcLinkedCapture[];
  canUpload: boolean;
  onChanged: () => void;
}) {
  const can = useProjectAccess(projectId);
  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      const capture = await uploadCapture(projectId, file, { captureType: 'photo_standard', ...(can.capturesCreate ? {} : { origin: 'qaqc_evidence' as const }) });
      return linkQaqcCapture(projectId, qaqcId, capture.id, kind);
    },
    onSuccess: onChanged,
  });

  return (
    <div>
      <div className="field-label mb-2">{kind === 'issue' ? 'Issue photos' : 'Response photos'}</div>
      {captures.length === 0 && <p className="text-xs text-ink-500 mb-2">No photos attached yet.</p>}
      {captures.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-2">
          {captures.map((c) => (
            <div key={c.id} className="w-16 h-16 rounded overflow-hidden border border-base-600 shrink-0 bg-base-700/40 flex items-center justify-center">
              {c.thumbnailUrl ? (
                <img src={c.thumbnailUrl} alt={c.title ?? 'Photo'} className="w-full h-full object-cover" />
              ) : (
                <span className="text-xs text-ink-500 px-2 text-center">{c.title ?? 'Photo'}</span>
              )}
            </div>
          ))}
        </div>
      )}
      {uploadMutation.isError && <p className="field-error">{apiErrorMessage(uploadMutation.error)}</p>}
      {canUpload && (
        <div className="flex flex-wrap gap-2">
        <AnimatedLabel animation={aCamera} className="btn-secondary !px-4 !py-2 cursor-pointer inline-flex">
          Add photo
          <input
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) uploadMutation.mutate(file);
              e.target.value = '';
            }}
          />
        </AnimatedLabel>
        <TakePhotoButton className="btn-secondary !px-4 !py-2 inline-flex" onPhoto={(file) => uploadMutation.mutate(file)} />
        </div>
      )}
    </div>
  );
}

