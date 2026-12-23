import { useCallback, useState } from 'react';
import { siteDrawingKeys } from '../../lib/query-keys';
import { useDropzone } from 'react-dropzone';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Modal } from '../ui/Modal';
import { apiErrorMessage } from '../../lib/api/client';
import { uploadAndAddSiteDrawingRevision, SITE_DRAWING_SELECTABLE_STATUSES, type SiteDrawingWorkflowStatus } from '../../lib/api/site-drawings.api';
import { WORKFLOW_STATUS_LABELS } from './siteDrawingDisplay';
import { Listbox } from '../ui/Listbox';
import { acceptedTypesLabel, dropzoneAccept } from '../../lib/document-upload';
import type { DocumentCategory } from '@engineeringos/types';

// The previous current revision is automatically marked superseded server-
// side the moment this one is registered (SiteDrawingsService.addRevision);
// it stays in the register, clearly labeled, never deleted (brief
// section 5).
export function AddRevisionModal({ open, onClose, projectId, drawingId, drawingTitle, documentCategory }: {
  open: boolean; onClose: () => void; projectId: string; drawingId: string; drawingTitle: string; documentCategory?: DocumentCategory;
}) {
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [revisionNumber, setRevisionNumber] = useState('');
  const [workflowStatus, setWorkflowStatus] = useState<SiteDrawingWorkflowStatus>('UNDER_REVIEW');
  const [issueDate, setIssueDate] = useState('');

  const onDrop = useCallback((accepted: File[]) => { if (accepted[0]) setFile(accepted[0]); }, []);
  const { getRootProps, getInputProps, isDragActive } = useDropzone({ onDrop, accept: dropzoneAccept(documentCategory), maxFiles: 1 });

  const [resolutionNote, setResolutionNote] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () => uploadAndAddSiteDrawingRevision(projectId, drawingId, file!, { revisionNumber, workflowStatus, issueDate: issueDate || undefined }, documentCategory),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.list(projectId) });
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.detail(projectId, drawingId) });
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.revisions(projectId, drawingId) });
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.dashboardStats(projectId) });
      const o = result.resolution?.outcome;
      if (!o || o === 'created' || o === 'revision_added') {
        setFile(null); setRevisionNumber(''); setWorkflowStatus('UNDER_REVIEW'); setIssueDate('');
        onClose();
      } else {
        // Nothing new became current: say exactly what happened to the file instead of closing as if it had.
        setResolutionNote(result.resolution!.message);
      }
    },
  });

  const canSubmit = Boolean(file && revisionNumber.trim() && !resolutionNote);

  return (
    <Modal open={open} onClose={onClose} eyebrow="Site Drawing Hub" title={`Add revision: ${drawingTitle}`}>
      <div className="space-y-4">
        <div
          {...getRootProps()}
          className={`rounded border-2 border-dashed px-6 py-8 text-center cursor-pointer transition-colors ${
            isDragActive ? 'border-blueprint bg-blueprint/5' : 'border-base-600 hover:border-base-500'
          }`}
        >
          <input {...getInputProps()} />
          {file ? <p className="text-sm text-ink-100">{file.name}</p> : <p className="text-sm text-ink-300">Drag the new revision's file here ({acceptedTypesLabel(documentCategory)}), or click to browse</p>}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="field-label" htmlFor="rev-number">Revision</label>
            <input id="rev-number" className="field-input" value={revisionNumber} onChange={(e) => setRevisionNumber(e.target.value)} placeholder="e.g. D" />
          </div>
          <div>
            <label className="field-label" htmlFor="rev-issue-date">Issue date</label>
            <input id="rev-issue-date" type="date" className="field-input" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <label className="field-label" htmlFor="rev-status">Workflow status</label>
            <Listbox id="rev-status" className="field-input" value={workflowStatus} onChange={(e) => setWorkflowStatus(e.target.value as SiteDrawingWorkflowStatus)}>
              {SITE_DRAWING_SELECTABLE_STATUSES.map((s) => <option key={s} value={s}>{WORKFLOW_STATUS_LABELS[s]}</option>)}
            </Listbox>
          </div>
        </div>
        {resolutionNote && <p className="text-xs text-warn" data-testid="resolution-note">{resolutionNote}</p>}
        {mutation.isError && <p className="field-error">{apiErrorMessage(mutation.error)}</p>}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="btn-ghost">Cancel</button>
          <button onClick={() => mutation.mutate()} disabled={!canSubmit || mutation.isPending} className="btn-primary">
            {mutation.isPending ? 'Uploading…' : 'Add revision'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
