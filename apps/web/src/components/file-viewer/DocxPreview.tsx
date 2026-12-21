import { useEffect, useRef, useState } from 'react';

// Word (.docx) preview with docx-preview (Apache-2.0). The document is rendered
// into a sandboxed iframe that may not run script (sandbox without
// allow-scripts), so whatever a document carries can never execute on our
// origin. Embedded HTML chunks (altChunk) are not rendered at all, and links
// keep only http(s)/mailto targets.

const FRAME_DOC = `<!doctype html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;background:#e5e7eb}
  .docx-wrapper{background:#e5e7eb !important;padding:16px !important}
  .docx-wrapper>section.docx{box-shadow:0 1px 4px rgba(15,23,42,.18);margin-bottom:16px !important}
  @media (max-width:820px){.docx-wrapper{padding:8px !important}}
</style></head><body></body></html>`;

export default function DocxPreview({ bytes }: { bytes: ArrayBuffer }) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [frameLoaded, setFrameLoaded] = useState(false);

  useEffect(() => {
    if (!frameLoaded) return;
    const doc = frameRef.current?.contentDocument;
    if (!doc) { setStatus('error'); return; }
    let cancelled = false;
    setStatus('loading');
    (async () => {
      const { renderAsync } = await import('docx-preview');
      if (cancelled) return;
      doc.body.innerHTML = '';
      const style = doc.createElement('div');
      doc.head.appendChild(style);
      await renderAsync(new Blob([bytes]), doc.body, style, {
        inWrapper: true,
        ignoreLastRenderedPageBreak: true,
        renderAltChunks: false,
        renderComments: false,
        renderChanges: false,
        useBase64URL: true,
        experimental: false,
      });
      doc.querySelectorAll('a[href]').forEach((a) => {
        const href = a.getAttribute('href') ?? '';
        if (!/^(https?:|mailto:|#)/i.test(href)) a.removeAttribute('href');
      });
      doc.querySelectorAll('script, iframe, object, embed').forEach((el) => el.remove());
    })()
      .then(() => { if (!cancelled) setStatus('ready'); })
      .catch(() => { if (!cancelled) setStatus('error'); });
    return () => { cancelled = true; };
  }, [bytes, frameLoaded]);

  return (
    <div className="relative h-full min-h-0">
      <iframe
        ref={frameRef}
        title="Word document preview"
        sandbox="allow-same-origin"
        srcDoc={FRAME_DOC}
        onLoad={() => setFrameLoaded(true)}
        className="w-full h-full border-0 bg-[#e5e7eb]"
      />
      {status === 'loading' && (
        <div className="absolute inset-0 grid place-items-center text-sm text-ink-500 bg-base-900/60">Rendering document…</div>
      )}
      {status === 'error' && (
        <div className="absolute inset-0 grid place-items-center p-8 text-center text-sm text-danger bg-base-900">
          This document could not be displayed. Download it to open it in Word.
        </div>
      )}
    </div>
  );
}
