import { useEffect, useRef, useState } from 'react';
import frameScript from './pptx-frame.ts?inline-bundle';

// PowerPoint preview. The renderer (pptx-preview) writes slide text into the
// page as raw HTML, so it runs inside an opaque-origin srcdoc iframe with
// sandbox="allow-scripts" only: a crafted slide cannot reach the app's
// cookies, storage, DOM or API. The file goes in by postMessage.
function frameDoc() {
  return `<!doctype html><html><head><meta charset="utf-8">
<style>html,body{margin:0;background:#1b1d22;color:#111;font-family:system-ui,sans-serif}#root{padding:8px;display:flex;flex-direction:column;align-items:center;gap:8px}</style>
</head><body><div id="root"></div><script>${frameScript}</script></body></html>`;
}

// Built once: the bundled renderer is large, and srcDoc must stay the same
// string between renders or React would reload the frame.
let cachedDoc: string | null = null;
const getFrameDoc = () => (cachedDoc ??= frameDoc());

export default function PptxPreview({ bytes }: { bytes: ArrayBuffer }) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [status, setStatus] = useState<'rendering' | 'done' | 'error'>('rendering');
  const [slides, setSlides] = useState(0);

  useEffect(() => {
    setStatus('rendering');
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow || event.data?.source !== 'eos-pptx') return;
      if (event.data.type === 'ready') {
        const copy = bytes.slice(0);
        frameRef.current?.contentWindow?.postMessage({ type: 'render', data: copy }, '*', [copy]);
      } else if (event.data.type === 'done') {
        setSlides(Number(event.data.slides) || 0);
        setStatus('done');
      } else if (event.data.type === 'error') {
        setStatus('error');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [bytes]);

  if (status === 'error') {
    return (
      <div className="h-full grid place-items-center p-8 text-center text-sm text-ink-300">
        This presentation could not be read. Download it to open it on your device.
      </div>
    );
  }
  return (
    <div className="h-full flex flex-col">
      <p className="px-4 py-2 text-xs text-ink-500 shrink-0" role="status">
        {status === 'rendering'
          ? 'Rendering slides…'
          : `${slides} slide${slides === 1 ? '' : 's'}. Layout is approximate; download the file for exact formatting.`}
      </p>
      <iframe
        ref={frameRef}
        title="Presentation preview"
        sandbox="allow-scripts"
        srcDoc={getFrameDoc()}
        className="flex-1 min-h-0 w-full border-0"
      />
    </div>
  );
}
