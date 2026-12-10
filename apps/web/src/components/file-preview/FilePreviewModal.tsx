import { lazy, Suspense } from 'react';
import { Modal } from '../ui/Modal';
import { fileKindOf, FILE_KIND_LABELS } from './fileKind';
import { PreviewMessage } from './PreviewMessage';

// Viewers are split out so the libraries behind them (pdf.js, docx-preview,
// SheetJS, three.js) only download when someone actually opens such a file.
const PdfViewer = lazy(() => import('../site-drawings/SiteDrawingPdfViewer').then((m) => ({ default: m.SiteDrawingPdfViewer })));
const WordViewer = lazy(() => import('./viewers').then((m) => ({ default: m.WordViewer })));
const SheetViewer = lazy(() => import('./viewers').then((m) => ({ default: m.SheetViewer })));
const MarkdownViewer = lazy(() => import('./viewers').then((m) => ({ default: m.MarkdownViewer })));
const TextViewer = lazy(() => import('./viewers').then((m) => ({ default: m.TextViewer })));
const StlViewer = lazy(() => import('./StlViewer'));
const PptxViewer = lazy(() => import('./PptxViewer'));

export interface PreviewFile {
  title: string;
  /** A short-lived signed URL for the stored file. */
  url: string;
  /** Anything ending in the file's real extension: a filename or storage key. */
  name: string;
  /** Optional caption, e.g. "Rev C · Drawing". */
  subtitle?: string;
}

// One "open any file" window for the whole app, in the spirit of an offline
// universal viewer: PDF, Word, PowerPoint, spreadsheets, Markdown, text, images, video,
// audio and STL models render in place; anything else offers a download.
export function FilePreviewModal({ file, onClose }: { file: PreviewFile | null; onClose: () => void }) {
  const kind = fileKindOf(file?.name);
  return (
    <Modal open={Boolean(file)} onClose={onClose} title={file?.title ?? ''} size="full">
      {file && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-500">
            <span className="badge bg-base-700 text-ink-300">{FILE_KIND_LABELS[kind]}</span>
            {file.subtitle && <span>{file.subtitle}</span>}
            <a href={file.url} target="_blank" rel="noopener noreferrer" download className="ml-auto btn-ghost !px-4 !py-2">
              Download
            </a>
          </div>
          <Suspense fallback={<PreviewMessage>Loading viewer…</PreviewMessage>}>
            {kind === 'pdf' && <PdfViewer fileUrl={file.url} />}
            {kind === 'word' && <WordViewer url={file.url} />}
            {kind === 'slides' && <PptxViewer url={file.url} />}
            {kind === 'sheet' && <SheetViewer url={file.url} />}
            {kind === 'markdown' && <MarkdownViewer url={file.url} />}
            {kind === 'text' && <TextViewer url={file.url} />}
            {kind === 'model3d' && <StlViewer url={file.url} />}
            {kind === 'image' && <img src={file.url} alt={file.title} className="mx-auto max-h-[75dvh] max-w-full object-contain rounded-lg" />}
            {kind === 'video' && <video src={file.url} controls playsInline className="mx-auto max-h-[75dvh] max-w-full rounded-lg bg-black" />}
            {kind === 'audio' && <div className="py-10"><audio src={file.url} controls className="w-full" /></div>}
            {kind === 'unsupported' && (
              <PreviewMessage>This file type can't be previewed here yet. Use Download to open it.</PreviewMessage>
            )}
          </Suspense>
        </div>
      )}
    </Modal>
  );
}
