import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { PROJECT_ORGANIZATION_SLOTS, PROJECT_ORGANIZATION_SLOT_LABELS, type ProjectOrganizationSlot } from '@engineeringos/types';
import { AnimatedButton } from '../../../components/ui/AnimatedIcon';
import aSend from 'react-useanimations/lib/send';
import aHelp from 'react-useanimations/lib/messageSquare';
import aReply from 'react-useanimations/lib/cornerUpLeft';
import aNext from 'react-useanimations/lib/arrowRightCircle';
import aCheckCircle from 'react-useanimations/lib/checkCircle';
import aReject from 'react-useanimations/lib/xOctagon';
import aReopen from 'react-useanimations/lib/rotateCcw';
import aDownload from 'react-useanimations/lib/download';
import { isRichTextEmpty } from '../../../components/ui/RichTextEditor';
import {
  submitRfi, requestClarification, closeRfi, reopenRfi, submitRfiForReview, decideRfiReview,
  type RfiListItem,
} from '../../../lib/api/rfis.api';
import { apiErrorMessage, apiDownload, exportWarnings } from '../../../lib/api/client';
import { Listbox } from '../../../components/ui/Listbox';
import type { RfiPermissions } from './rfi-permissions';

type ActionPermissions = Pick<RfiPermissions,
  'canSubmit' | 'canRequestClarification' | 'canRespond' | 'canClose' | 'canReopen' | 'canSubmitForReview' | 'canDecideReview'>;

/** Runs a download, tracking its pending state and error message. */
function useDownload(download: () => Promise<void>) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function run() {
    setError('');
    setPending(true);
    try {
      await download();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setPending(false);
    }
  }
  return { pending, error, run };
}

/** Workflow transitions (submit, clarify, respond, review, close, reopen) and exports. */
export function RfiActionBar({ projectId, rfi, permissions, answerDraft, onRespond, respondPending, onChanged }: {
  projectId: string;
  rfi: RfiListItem;
  permissions: ActionPermissions;
  answerDraft: string;
  onRespond: () => void;
  respondPending: boolean;
  onChanged: () => void;
}) {
  const { canSubmit, canRequestClarification, canRespond, canClose, canReopen, canSubmitForReview, canDecideReview } = permissions;
  const [clarifyOpen, setClarifyOpen] = useState(false);
  const [clarifyReason, setClarifyReason] = useState('');
  const [reviewRejectOpen, setReviewRejectOpen] = useState(false);
  const [reviewRejectComment, setReviewRejectComment] = useState('');
  // Which party is closing this RFI, shared by "Close RFI" and review
  // approval (an RFI is closed one way or the other, never both). The UI
  // requires it; the API keeps it optional (see CloseRfiDto/DecideReviewDto).
  const [closingOrgSlot, setClosingOrgSlot] = useState<ProjectOrganizationSlot | ''>('');

  const submitMutation = useMutation({
    mutationFn: () => submitRfi(projectId, rfi.id),
    onSuccess: onChanged,
  });
  const clarifyMutation = useMutation({
    mutationFn: () => requestClarification(projectId, rfi.id, clarifyReason.trim()),
    onSuccess: () => {
      setClarifyOpen(false);
      setClarifyReason('');
      onChanged();
    },
  });
  const closeMutation = useMutation({
    mutationFn: () => closeRfi(projectId, rfi.id, { organizationSlot: closingOrgSlot || undefined }),
    onSuccess: onChanged,
  });
  const reopenMutation = useMutation({
    mutationFn: () => reopenRfi(projectId, rfi.id),
    onSuccess: onChanged,
  });
  const submitForReviewMutation = useMutation({
    mutationFn: () => submitRfiForReview(projectId, rfi.id),
    onSuccess: onChanged,
  });
  const decideReviewMutation = useMutation({
    mutationFn: (payload: { decision: 'approved' | 'rejected'; comment?: string; organizationSlot?: ProjectOrganizationSlot }) =>
      decideRfiReview(projectId, rfi.id, payload),
    onSuccess: () => {
      setReviewRejectOpen(false);
      setReviewRejectComment('');
      onChanged();
    },
  });

  const baseName = rfi.rfiNumber ?? rfi.id;
  const pdf = useDownload(async () => {
    await apiDownload(`/projects/${projectId}/rfis/${rfi.id}/pdf`, `${baseName}.pdf`);
  });
  const [xlsWarning, setXlsWarning] = useState('');
  const xls = useDownload(async () => {
    setXlsWarning('');
    const headers = await apiDownload(`/projects/${projectId}/rfis/${rfi.id}/xls`, `${baseName}.xlsx`);
    setXlsWarning(exportWarnings(headers).join(' '));
  });

  return (
    <>
      {pdf.error && <p className="field-error">{pdf.error}</p>}
      {xls.error && <p className="field-error">{xls.error}</p>}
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
            onClick={() => onRespond()}
            disabled={isRichTextEmpty(answerDraft) || respondPending}
            className="btn-primary !px-4 !py-2 "
          >
            {respondPending ? 'Submitting…' : 'Respond'}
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

        <AnimatedButton animation={aDownload} onClick={pdf.run} disabled={pdf.pending} className="btn-secondary !px-4 !py-2 ml-auto">
          {pdf.pending ? 'Preparing…' : 'Download PDF'}
        </AnimatedButton>
        <AnimatedButton animation={aDownload}
          onClick={xls.run}
          disabled={xls.pending}
          className="btn-secondary !px-4 !py-2 "
          title="Editable spreadsheet, formatted to match the PDF"
        >
          {xls.pending ? 'Preparing…' : 'Download XLS'}
        </AnimatedButton>
      </div>
    </>
  );
}
