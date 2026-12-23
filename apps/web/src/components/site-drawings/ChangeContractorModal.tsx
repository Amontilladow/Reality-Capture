import { useState } from 'react';
import { siteDrawingKeys } from '../../lib/query-keys';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Modal } from '../ui/Modal';
import { apiErrorMessage } from '../../lib/api/client';
import {
  changeDocumentContractor, DOCUMENT_CATEGORY_RULES,
  type ContractorPartyType, type DocumentCategory, type SiteDrawingWithCurrentRevision,
} from '../../lib/api/site-drawings.api';
import { DocumentScopeFields } from './DocumentScopeFields';

// Projects Documents Hub: files a document under another contractor on the same project, for a document that was
// uploaded under the wrong one. Nothing else changes: the id, number, revisions, history, share links and QR codes
// stay as they are, and the move is written to the audit log. The server refuses it when the new contractor already
// has the same document number in this category, or when the contractor is deactivated or of the wrong party.
export function ChangeContractorModal({ open, onClose, projectId, drawing }: {
  open: boolean; onClose: () => void; projectId: string; drawing: SiteDrawingWithCurrentRevision;
}) {
  const queryClient = useQueryClient();
  const category = drawing.documentCategory as DocumentCategory;
  const rule = DOCUMENT_CATEGORY_RULES[category];
  const [submissionType, setSubmissionType] = useState<ContractorPartyType | ''>(drawing.submissionType ?? '');
  const [contractorId, setContractorId] = useState('');
  const partyType = rule.fixedPartyType ?? (submissionType || null);
  const unchanged = contractorId === drawing.contractorId && partyType === drawing.submissionType;

  const mutation = useMutation({
    mutationFn: () => changeDocumentContractor(projectId, drawing.id, {
      contractorId, ...(rule.fixedPartyType ? {} : { submissionType: submissionType as ContractorPartyType }),
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.detail(projectId, drawing.id) });
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.list(projectId) });
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.hubCounts(projectId) });
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.filterOptions(projectId) });
      onClose();
    },
  });

  return (
    <Modal open={open} onClose={onClose} eyebrow={rule.label} title="Change contractor">
      <div className="space-y-4">
        <p className="text-xs text-ink-500">
          Document {drawing.drawingNumber} is filed under <span className="text-ink-100">{drawing.contractorName ?? 'no contractor'}</span>.
          Moving it keeps its number, revisions, history, share links and QR codes. The move is recorded in the audit log.
        </p>
        <DocumentScopeFields
          idPrefix="move" projectId={projectId} enabled={open} category={category} showDiscipline={false}
          docTab={null} onDocTab={() => undefined}
          submissionType={submissionType} onSubmissionType={(p) => { setSubmissionType(p); setContractorId(''); }}
          contractorId={contractorId} onContractor={setContractorId}
        />
        {mutation.isError && <p className="field-error">{apiErrorMessage(mutation.error)}</p>}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="btn-ghost">Cancel</button>
          <button onClick={() => mutation.mutate()} disabled={!contractorId || !partyType || unchanged || mutation.isPending} className="btn-primary">
            {mutation.isPending ? 'Moving…' : 'Move document'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
