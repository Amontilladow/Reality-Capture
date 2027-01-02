import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { getDocumentByToken } from '../../lib/api/documents.api';
import { apiErrorMessage } from '../../lib/api/client';
import { useDocumentTitle } from '../../lib/hooks/use-document-title';
import { DOC_TYPE_LABELS } from '../../lib/constants/document-constants';
import { LogoMark, Wordmark } from '../../components/ui/LogoMark';
import { ThemeToggle } from '../../components/ui/ThemeToggle';
import { FileViewerModal, type FileViewerSource } from '../../components/file-viewer/FileViewerModal';
import { detectFileKind, nameWithExtension } from '../../components/file-viewer/fileKind';

// No M4OS account, no session; the opaque token in the URL is the
// only credential. Deliberately outside ProtectedRoute/AppShell, same as
// ProgressReportExternalPage/RfiExternalPage; nothing else in the app is
// reachable from here.
export default function DocumentExternalPage() {
  const { token } = useParams<{ token: string }>();

  const docQuery = useQuery({
    queryKey: ['document-external', token],
    queryFn: () => getDocumentByToken(token!),
    enabled: Boolean(token),
    retry: false,
  });

  const doc = docQuery.data;
  const [viewing, setViewing] = useState<FileViewerSource | null>(null);
  const filename = doc ? nameWithExtension(doc.title, doc.downloadUrl) : '';
  const canView = Boolean(doc) && detectFileKind({ filename }) !== 'unsupported';

  useDocumentTitle(doc ? doc.title : undefined);

  return (
    <main className="min-h-screen bg-base-950 flex flex-col items-center px-4 py-10">
      <div className="fixed top-4 right-4 z-10">
        <ThemeToggle />
      </div>
      <div className="w-full max-w-lg">
        <div className="flex items-center gap-2 mb-8 justify-center">
          <LogoMark className="w-9 h-9" />
          <Wordmark className="text-lg text-ink-100" />
        </div>

        {docQuery.isLoading && (
          <div className="panel tick-frame p-8 text-center text-sm text-ink-500">Loading…</div>
        )}

        {docQuery.isError && (
          <><h1 className="sr-only">This link does not work</h1><div className="panel tick-frame p-8 text-center text-sm text-danger">{apiErrorMessage(docQuery.error)}</div></>
        )}

        {doc && (
          <div className="panel tick-frame p-6 text-center">
            <div className="text-xs text-ink-500 font-medium">{DOC_TYPE_LABELS[doc.docType]}</div>
            <h1 className="text-xl font-semibold text-ink-100 mt-2">{doc.title}</h1>
            {(doc.documentNumber || doc.revision) && (
              <div className="text-xs text-ink-500 mt-2">
                {doc.documentNumber ?? ''}{doc.documentNumber && doc.revision ? ' · Rev ' : doc.revision ? 'Rev ' : ''}{doc.revision ?? ''}
              </div>
            )}
            <div className="mt-6 flex justify-center gap-4">
              {canView && (
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => setViewing({ filename, getUrl: async () => doc.downloadUrl, onDownload: () => window.location.assign(doc.downloadUrl) })}
                >
                  View
                </button>
              )}
              <a href={doc.downloadUrl} className={canView ? 'btn-ghost' : 'btn-primary'}>
                Download
              </a>
            </div>
          </div>
        )}
      </div>
      <FileViewerModal source={viewing} onClose={() => setViewing(null)} />
    </main>
  );
}
