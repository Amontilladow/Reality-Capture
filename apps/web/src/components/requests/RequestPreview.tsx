import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { fetchRequestPdf } from '../../lib/api/requests.api';
import { requestKeys } from '../../lib/query-keys';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

/** Shows the printed form in the page itself (no download, no browser PDF plug-in), sized to the available width so it reads on a phone. */
export function RequestPreview({ id, version }: { id: string; version: string }) {
  const bytes = useQuery({ queryKey: requestKeys.pdf(id, version), queryFn: () => fetchRequestPdf(id), staleTime: 0 });
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'idle' | 'rendering' | 'done' | 'error'>('idle');

  useEffect(() => {
    if (!bytes.data || !host.current) return;
    const el = host.current; let cancelled = false; let doc: pdfjsLib.PDFDocumentProxy | null = null;
    setState('rendering');
    (async () => {
      try {
        doc = await pdfjsLib.getDocument({ data: new Uint8Array(bytes.data.slice(0)) }).promise;
        el.replaceChildren();
        const cssWidth = Math.max(240, el.clientWidth || 320);
        for (let n = 1; n <= doc.numPages && !cancelled; n++) {
          const page = await doc.getPage(n);
          const base = page.getViewport({ scale: 1 });
          const scale = cssWidth / base.width; const ratio = Math.min(window.devicePixelRatio || 1, 2);
          const vp = page.getViewport({ scale: scale * ratio });
          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
          canvas.style.width = '100%'; canvas.style.height = 'auto';
          canvas.className = 'block bg-white rounded border border-base-600 mb-4'; canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', `Form page ${n}`);
          el.appendChild(canvas);
          await page.render({ canvasContext: canvas.getContext('2d')!, viewport: vp }).promise;
        }
        if (!cancelled) setState('done');
      } catch { if (!cancelled) setState('error'); }
    })();
    return () => { cancelled = true; void doc?.destroy(); };
  }, [bytes.data]);

  return (
    <div data-testid="request-preview">
      {(bytes.isLoading || state === 'rendering') && <p className="text-sm text-ink-500 mb-2">Preparing preview…</p>}
      {(bytes.isError || state === 'error') && <p role="alert" className="field-error">The preview could not be shown. You can still use Download form (PDF).</p>}
      <div ref={host} />
    </div>
  );
}
