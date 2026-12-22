import { lazy, Suspense, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useDialog } from '../../lib/hooks/use-dialog';
import { SiteDrawingPdfViewer } from '../site-drawings/SiteDrawingPdfViewer';
import { detectFileKind, KIND_LABEL, MAX_PREVIEW_BYTES, type FileKind } from './fileKind';
import { fetchFileBytes, FileTooLargeError } from './fetchFile';
import { formatBytes } from '../../lib/format';

// One viewer for every stored file in the app: Documents, the Engineering
// Library, the Private Vault, external share links and record attachments
// (RFIs, issues, snags, QA/QC) all open files here.
// Heavy renderers (Word, PowerPoint, Excel, DXF, STL) are separate chunks loaded only when a
// file of that kind is opened.

const DocxPreview = lazy(() => import('./DocxPreview'));
const SheetPreview = lazy(() => import('./SheetPreview'));
const CadPreview = lazy(() => import('./CadPreview'));
const TextPreview = lazy(() => import('./TextPreview'));
const PptxPreview = lazy(() => import('./PptxPreview'));
const StlPreview = lazy(() => import('./StlPreview'));

export interface FileViewerSource {
  /** Display name, ideally with its extension (used to pick the viewer). */
  filename: string;
  mimeType?: string | null;
  /** Returns a fresh, short-lived URL for the file's bytes. Called once per open. */
  getUrl: () => Promise<string>;
  /** Starts a normal download (the app's existing download flow). */
  onDownload?: () => void;
  /** A warning shown in red under the header, e.g. SUPERSEDED. */
  banner?: string;
}

const NEEDS_BYTES: FileKind[] = ['docx', 'pptx', 'sheet', 'csv', 'dxf', 'dwg', 'stl', 'text'];

export function FileViewerModal({ source, onClose }: { source: FileViewerSource | null; onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useDialog(Boolean(source), onClose, panelRef);
  if (!source) return null;
  return createPortal(
    <div className="fixed inset-0 z-[85] flex items-stretch justify-center sm:p-4">
      <div className="dialog-backdrop-in absolute inset-0 bg-base-950/80 backdrop-blur-sm" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="dialog-in relative w-full max-w-6xl h-[100dvh] sm:h-[calc(100dvh-2rem)] sm:rounded-card border border-ink-100/10 bg-base-800 text-ink-100 shadow-xl overflow-hidden flex flex-col focus:outline-none"
      >
        <FileViewerBody key={source.filename} source={source} titleId={titleId} onClose={onClose} />
      </div>
    </div>,
    document.body,
  );
}

function FileViewerBody({ source, titleId, onClose }: { source: FileViewerSource; titleId: string; onClose: () => void }) {
  const kind = detectFileKind({ filename: source.filename, mimeType: source.mimeType });
  const [url, setUrl] = useState<string | null>(null);
  const [bytes, setBytes] = useState<ArrayBuffer | null>(null);
  const [error, setError] = useState<ReactNode | null>(null);
  const [mediaFailed, setMediaFailed] = useState(false);

  useEffect(() => {
    if (kind === 'unsupported') return;
    const ctrl = new AbortController();
    (async () => {
      const u = await source.getUrl();
      if (ctrl.signal.aborted) return;
      if (NEEDS_BYTES.includes(kind) || kind === 'image') {
        const b = await fetchFileBytes(u, MAX_PREVIEW_BYTES[kind], ctrl.signal);
        if (ctrl.signal.aborted) return;
        if (kind === 'image') {
          // Re-typed blob so the browser decodes it as an image even though
          // storage serves every file as application/octet-stream.
          setUrl(URL.createObjectURL(new Blob([b], source.mimeType?.startsWith('image/') ? { type: source.mimeType } : undefined)));
        } else setBytes(b);
      } else setUrl(u);
    })().catch((e: unknown) => {
      if (ctrl.signal.aborted) return;
      if (e instanceof FileTooLargeError) {
        setError(`This file is ${formatBytes(e.bytes)}, which is too large to open in the browser (limit ${formatBytes(e.limit)}).`);
      } else setError('The file could not be loaded. Check your connection and try again, or download it.');
    });
    return () => ctrl.abort();
  }, [kind, source]);

  useEffect(() => () => { if (url?.startsWith('blob:')) URL.revokeObjectURL(url); }, [url]);

  const fallback = (message: ReactNode) => (
    <div className="h-full grid place-items-center p-8 text-center">
      <div className="max-w-sm">
        <p className="text-sm text-ink-300">{message}</p>
        {source.onDownload && (
          <button type="button" className="btn-primary mt-6" onClick={source.onDownload}>Download</button>
        )}
      </div>
    </div>
  );

  let body: ReactNode;
  if (kind === 'unsupported') body = fallback('This file type cannot be previewed in the browser yet. Download it to open it on your device.');
  else if (error) body = fallback(error);
  else if (mediaFailed) body = fallback('Your browser cannot play this file. Download it to open it on your device.');
  else if (kind === 'pdf') body = url ? <div className="h-full overflow-auto"><SiteDrawingPdfViewer fileUrl={url} /></div> : <Loading />;
  else if (kind === 'image') body = url ? (
    <div className="h-full overflow-auto grid place-items-center bg-base-900 p-2">
      <img src={url} alt={source.filename} className="max-w-full max-h-full object-contain" onError={() => setMediaFailed(true)} />
    </div>
  ) : <Loading />;
  else if (kind === 'video') body = url ? (
    <div className="h-full grid place-items-center bg-black">
      <video src={url} controls playsInline className="max-w-full max-h-full" onError={() => setMediaFailed(true)} />
    </div>
  ) : <Loading />;
  else if (kind === 'audio') body = url ? (
    <div className="h-full grid place-items-center p-8">
      <audio src={url} controls className="w-full max-w-md" onError={() => setMediaFailed(true)} />
    </div>
  ) : <Loading />;
  else if (!bytes) body = <Loading />;
  else body = (
    <Suspense fallback={<Loading />}>
      {kind === 'docx' && <DocxPreview bytes={bytes} />}
      {kind === 'sheet' && <SheetPreview bytes={bytes} format="xlsx" />}
      {kind === 'csv' && <SheetPreview bytes={bytes} format="csv" />}
      {(kind === 'dxf' || kind === 'dwg') && <CadPreview bytes={bytes} format={kind} />}
      {kind === 'text' && <TextPreview bytes={bytes} />}
      {kind === 'pptx' && <PptxPreview bytes={bytes} />}
      {kind === 'stl' && <StlPreview bytes={bytes} />}
    </Suspense>
  );

  return (
    <>
      <div className="flex items-center gap-4 px-4 py-4 shrink-0 border-b border-ink-100/10">
        <div className="min-w-0 flex-1">
          <h3 id={titleId} className="text-sm font-semibold truncate">{source.filename}</h3>
          <div className="text-xs text-ink-500">{KIND_LABEL[kind]}</div>
        </div>
        {source.onDownload && (
          <button type="button" className="btn-ghost !px-4 !py-2 text-sm" onClick={source.onDownload}>Download</button>
        )}
        <button
          type="button"
          onClick={onClose}
          className="w-10 h-10 -mr-2 shrink-0 grid place-items-center rounded-full text-ink-500 hover:text-ink-100 hover:bg-ink-100/10"
          aria-label="Close"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      {source.banner && (
        <p role="status" className="shrink-0 px-4 py-2 text-sm font-semibold text-red-400 bg-red-500/10 border-b border-red-500/30">{source.banner}</p>
      )}
      <div className="flex-1 min-h-0 relative">{body}</div>
    </>
  );
}

function Loading() {
  return <div className="h-full grid place-items-center text-sm text-ink-500">Loading…</div>;
}
