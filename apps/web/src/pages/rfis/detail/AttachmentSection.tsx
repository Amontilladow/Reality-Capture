import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { RFI_DOCUMENT_TYPES, RFI_DOCUMENT_TYPE_LABELS, type RfiAttachmentKind, type RfiDocumentType } from '@engineeringos/types';
import { WithAnimatedIcon } from '../../../components/ui/AnimatedIcon';
import aPaperclip from 'react-useanimations/lib/paperclip';
import { uploadRfiAttachment, deleteRfiAttachment, type RfiAttachment } from '../../../lib/api/rfis.api';
import { formatDateTime } from '../../../lib/constants/issue-constants';
import { apiErrorMessage } from '../../../lib/api/client';
import { Listbox } from '../../../components/ui/Listbox';
import { TakePhotoButton } from '../../../components/ui/TakePhotoButton';
import { formatBytes } from '../../../lib/format';
import { FileAttachmentLink } from '../../../components/file-viewer/FileAttachmentLink';

export function AttachmentSection({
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
          <table className="block sm:table w-full text-xs">
            <thead className="hidden sm:table-header-group">
              <tr className="text-left text-ink-500 border-b border-base-600">
                <th className="py-2 pr-4 font-medium">File</th>
                <th className="py-2 pr-4 font-medium">Document type</th>
                <th className="py-2 pr-4 font-medium">Revision</th>
                <th className="py-2 pr-4 font-medium">Uploaded by</th>
                <th className="py-2 pr-4 font-medium">Date</th>
                <th className="py-2 pr-4 font-medium" />
              </tr>
            </thead>
            <tbody className="block sm:table-row-group">
              {attachments.map((a) => (
                <tr key={a.id} className="flex flex-wrap items-baseline gap-x-4 sm:table-row border-b border-base-700/60 last:border-0">
                  <td className="basis-full pt-2 sm:py-2 pr-4 [overflow-wrap:anywhere]">
                    {a.attachmentReadUrl ? (
                      <FileAttachmentLink url={a.attachmentReadUrl} name={a.filename} className="text-blueprint hover:text-blueprint-hover underline">
                        {a.filename}
                      </FileAttachmentLink>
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
                  <td className="ml-auto py-2 text-right">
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
        <div className="flex flex-wrap items-center gap-2">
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
