import { useMemo, useState, type ReactNode } from 'react';
import { FileViewerModal, type FileViewerSource } from './FileViewerModal';

// Drop-in replacement for an attachment's <a href={readUrl} target="_blank">:
// opens the file in the app's file viewer, which still offers Download.
export function FileAttachmentLink({
  url, name, mimeType, className, children,
}: {
  /** The attachment's signed read URL. */
  url: string;
  /** The original filename; its extension picks the viewer. */
  name: string;
  mimeType?: string | null;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const source = useMemo<FileViewerSource>(() => ({
    filename: name,
    mimeType,
    getUrl: async () => url,
    onDownload: () => window.open(url, '_blank', 'noopener,noreferrer'),
  }), [url, name, mimeType]);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={`text-left ${className ?? ''}`}>
        {children}
      </button>
      <FileViewerModal source={open ? source : null} onClose={() => setOpen(false)} />
    </>
  );
}
