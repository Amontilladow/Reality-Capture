import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '../../components/layout/PageHeader';
import { Pagination } from '../../components/ui/Pagination';
import { usePage } from '../../lib/hooks/use-page';
import { DocumentUploadModal } from '../../components/documents/DocumentUploadModal';
import { DocumentShareModal } from '../../components/documents/DocumentShareModal';
import { getDocument, listDocuments } from '../../lib/api/documents.api';
import { apiErrorMessage } from '../../lib/api/client';
import { FileViewerModal, type FileViewerSource } from '../../components/file-viewer/FileViewerModal';
import { nameWithExtension } from '../../components/file-viewer/fileKind';
import { getProject } from '../../lib/api/projects.api';
import { DOC_TYPES, DOC_TYPE_LABELS, DOC_SOURCE_LABELS } from '../../lib/constants/document-constants';
import { Listbox } from '../../components/ui/Listbox';
import { RegisterList, RegisterRow, shortStatusCode } from '../../components/ui/Register';
import { Menu } from '../../components/ui/Menu';
import { projectKeys } from '../../lib/query-keys';

export default function DocumentsPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const [docType, setDocType] = useState('');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [shareTarget, setShareTarget] = useState<{ id: string; title: string } | null>(null);
  const [viewing, setViewing] = useState<FileViewerSource | null>(null);
  const [viewError, setViewError] = useState('');

  // Fetches the record for its fresh signed URL and stored object name (the
  // title is free text and often has no extension), then opens the viewer.
  async function openDocument(documentId: string, title: string) {
    setViewError('');
    try {
      const doc = await getDocument(projectId!, documentId);
      if (!doc.downloadUrl) { setViewError('This document has no stored file to open.'); return; }
      const url = doc.downloadUrl;
      const filename = nameWithExtension(title, doc.storageKey ?? url);
      setViewing({
        filename,
        getUrl: async () => url,
        onDownload: () => window.open(url, '_blank', 'noopener'),
      });
    } catch (e) {
      setViewError(apiErrorMessage(e));
    }
  }

  const projectQuery = useQuery({
    queryKey: projectKeys.detail(projectId),
    queryFn: () => getProject(projectId!),
    enabled: Boolean(projectId),
  });

  const [page, setPage] = usePage(['documents', projectId, docType]);
  const documentsQuery = useQuery({
    queryKey: ['documents', projectId, docType, page],
    queryFn: () => listDocuments(projectId!, { page, perPage: 100, docType: docType || undefined }),
    enabled: Boolean(projectId),
  });

  if (!projectId) return null;

  return (
    <>
      <PageHeader
        eyebrow={projectQuery.data?.name ?? 'Project'}
        title="Documents"
        actions={
          <button onClick={() => setUploadOpen(true)} className="btn-primary">
            + Add document
          </button>
        }
      />

      <div className="p-4 sm:p-6 space-y-4">
        <div className="flex items-center gap-4">
          <Listbox aria-label="Document type" className="field-input w-auto" value={docType} onChange={(e) => setDocType(e.target.value)}>
            <option value="">All types</option>
            {DOC_TYPES.map((t) => (
              <option key={t} value={t}>{DOC_TYPE_LABELS[t]}</option>
            ))}
          </Listbox>
          {documentsQuery.data?.meta && (
            <span className="text-xs text-ink-500 ml-auto">
              {documentsQuery.data.meta.total} document{documentsQuery.data.meta.total === 1 ? '' : 's'}
            </span>
          )}
        </div>

        {viewError && <div className="text-sm text-danger" role="alert">{viewError}</div>}
        {documentsQuery.isLoading && <div className="text-sm text-ink-500">Loading…</div>}

        {documentsQuery.data?.data.length === 0 && (
          <div className="tick-frame panel p-12 text-center text-sm text-ink-500">
            No documents yet. Upload a file or link an external one to get started.
          </div>
        )}

        {(documentsQuery.data?.data.length ?? 0) > 0 && (
          <>
          <div className="md:hidden">
            <RegisterList label="Documents">
              {(documentsQuery.data?.data ?? []).map((d) => {
                const typeLabel = DOC_TYPE_LABELS[d.docType];
                const open = () => {
                  if (d.source === 'manual_link' || d.externalUrl) window.open(d.externalUrl, '_blank', 'noreferrer');
                  else if (d.source === 'internal' && d.storageKey) void openDocument(d.id, d.title);
                };
                return (
                  <RegisterRow
                    key={d.id}
                    code={shortStatusCode(typeLabel)} codeLabel={typeLabel} tone="info"
                    number={d.documentNumber ?? (DOC_SOURCE_LABELS[d.source] ?? d.source)} title={d.title}
                    meta={{ top: d.revision ? `Rev ${d.revision}` : undefined, bottom: DOC_SOURCE_LABELS[d.source] ?? d.source }}
                    onOpen={open}
                    trailing={d.source === 'internal' ? <Menu label={`Actions for ${d.title}`} buttonClassName="btn-ghost !px-2" buttonContent={<span aria-hidden="true">⋯</span>} sections={[{ items: [{ label: 'Share', onSelect: () => setShareTarget({ id: d.id, title: d.title }) }] }]} /> : undefined}
                  />
                );
              })}
            </RegisterList>
          </div>
          <div className="hidden md:block panel tick-frame overflow-x-auto" tabIndex={0}>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-ink-500 border-b border-base-600">
                  <th className="px-4 py-2 font-medium">Title</th>
                  <th className="px-4 py-2 font-medium">Type</th>
                  <th className="px-4 py-2 font-medium">Number</th>
                  <th className="px-4 py-2 font-medium">Revision</th>
                  <th className="px-4 py-2 font-medium">Source</th>
                  <th className="px-4 py-2 font-medium">Uploaded by</th>
                  <th className="px-4 py-2 font-medium" />
                </tr>
              </thead>
              <tbody>
                {(documentsQuery.data?.data ?? []).map((d) => (
                  <tr key={d.id} className="border-b border-base-700/60 last:border-0 hover:bg-base-700">
                    <td className="px-4 py-2">
                      {d.source === 'manual_link' || d.externalUrl ? (
                        <a href={d.externalUrl} target="_blank" rel="noreferrer" className="text-blueprint hover:text-blueprint-hover">
                          {d.title}
                        </a>
                      ) : d.source === 'internal' && d.storageKey ? (
                        <button type="button" onClick={() => void openDocument(d.id, d.title)} className="text-left text-blueprint hover:text-blueprint-hover">
                          {d.title}
                        </button>
                      ) : (
                        d.title
                      )}
                    </td>
                    <td className="px-4 py-2 text-ink-300">{DOC_TYPE_LABELS[d.docType]}</td>
                    <td className="px-4 py-2 text-ink-300">{d.documentNumber ?? '—'}</td>
                    <td className="px-4 py-2 text-ink-300">{d.revision ?? '—'}</td>
                    <td className="px-4 py-2">
                      <span className="badge bg-base-700 text-ink-500">{DOC_SOURCE_LABELS[d.source] ?? d.source}</span>
                    </td>
                    <td className="px-4 py-2 text-ink-500">{(d as unknown as { uploadedByName?: string }).uploadedByName ?? '—'}</td>
                    <td className="px-4 py-2 text-right">
                      {/* Only an internally-stored upload has a file of ours to hand out;
                          an external reference (Procore/Aconex/SharePoint/BIM360/a manual
                          link) has no object here to share; see DocumentsService.createShare(). */}
                      {d.source === 'internal' && (
                        <button onClick={() => setShareTarget({ id: d.id, title: d.title })} className="btn-ghost !px-2 !py-2 ">
                          Share
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
        {documentsQuery.data?.meta && (
          <div className="mt-4">
            <Pagination page={page} pageSize={documentsQuery.data.meta.perPage} total={documentsQuery.data.meta.total} onPageChange={setPage} />
          </div>
        )}
      </div>

      <FileViewerModal source={viewing} onClose={() => setViewing(null)} />
      <DocumentUploadModal open={uploadOpen} onClose={() => setUploadOpen(false)} projectId={projectId} />
      {shareTarget && (
        <DocumentShareModal
          projectId={projectId}
          documentId={shareTarget.id}
          documentTitle={shareTarget.title}
          onClose={() => setShareTarget(null)}
        />
      )}
    </>
  );
}
