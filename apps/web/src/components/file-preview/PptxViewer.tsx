import { useEffect, useRef, useState } from 'react';
import frameScript from './pptx-frame.ts?inline-bundle';
import { useFileBytes } from './useFileBytes';
import { PreviewMessage } from './PreviewMessage';

// The frame gets scripts but no same-origin access, popups, forms or top
// navigation: whatever a slide contains stays inside it.
function frameDoc() {
  return `<!doctype html><html><head><meta charset="utf-8">
<style>html,body{margin:0;background:#1b1d22;color:#111;font-family:system-ui,sans-serif}#root{padding:8px;display:flex;flex-direction:column;align-items:center;gap:8px}</style>
</head><body><div id="root"></div><script>${frameScript}</script></body></html>`;
}

// Built once: the bundled renderer is large, and srcDoc must stay the same
// string between renders or React would reload the frame.
let cachedDoc: string | null = null;
const getFrameDoc = () => (cachedDoc ??= frameDoc());

export default function PptxViewer({ url }: { url: string }) {
  const state = useFileBytes(url);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [status, setStatus] = useState<'rendering' | 'done' | 'error'>('rendering');
  const [message, setMessage] = useState('');
  const [slides, setSlides] = useState(0);

  useEffect(() => {
    if (state.status !== 'ready') return;
    setStatus('rendering');
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow || event.data?.source !== 'eos-pptx') return;
      if (event.data.type === 'ready') {
        const copy = state.data.slice(0);
        frameRef.current?.contentWindow?.postMessage({ type: 'render', data: copy }, '*', [copy]);
      } else if (event.data.type === 'done') {
        setSlides(Number(event.data.slides) || 0);
        setStatus('done');
      } else if (event.data.type === 'error') {
        setMessage('This presentation could not be read.');
        setStatus('error');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [state]);

  if (state.status === 'loading') return <PreviewMessage>Loading…</PreviewMessage>;
  if (state.status === 'error') return <PreviewMessage tone="error">{state.message}</PreviewMessage>;
  return (
    <div className="space-y-2">
      {status === 'error' && <PreviewMessage tone="error">{message}</PreviewMessage>}
      {status === 'rendering' && <p className="text-xs text-ink-500" role="status">Rendering slides…</p>}
      {status === 'done' && (
        <p className="text-xs text-ink-500">
          {slides} slide{slides === 1 ? '' : 's'}. Layout is approximate; download the file for exact formatting.
        </p>
      )}
      <iframe
        ref={frameRef}
        title="Presentation preview"
        sandbox="allow-scripts"
        srcDoc={getFrameDoc()}
        className={`w-full h-[60dvh] rounded-lg border border-base-600 ${status === 'error' ? 'hidden' : ''}`}
      />
    </div>
  );
}
