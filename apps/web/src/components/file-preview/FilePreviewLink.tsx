import { useState, type ReactNode } from 'react';
import { FilePreviewModal } from './FilePreviewModal';

// Drop-in replacement for an attachment's <a href={readUrl} target="_blank">:
// opens the file in the in-app viewer instead (which still offers Download).
export function FilePreviewLink({
  url, name, title, className, children,
}: {
  url: string;
  /** The original filename; its extension picks the viewer. */
  name: string;
  title?: string;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={`text-left ${className ?? ''}`}>
        {children}
      </button>
      <FilePreviewModal file={open ? { url, name, title: title ?? name } : null} onClose={() => setOpen(false)} />
    </>
  );
}
