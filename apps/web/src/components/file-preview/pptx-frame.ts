// Runs inside a sandboxed, opaque-origin iframe (see PptxViewer). The
// PowerPoint renderer writes slide text into the page as raw HTML, so a
// crafted .pptx could carry script; here that script cannot reach the app's
// cookies, storage, DOM or API. Bundled into one inline script through the
// `?inline-bundle` import (see vite.config.ts).
import { init } from 'pptx-preview';

type Incoming = { type: 'render'; data: ArrayBuffer };

const post = (msg: Record<string, unknown>) => parent.postMessage({ source: 'eos-pptx', ...msg }, '*');

window.addEventListener('message', async (event: MessageEvent<Incoming>) => {
  if (event.source !== parent || event.data?.type !== 'render') return;
  const root = document.getElementById('root')!;
  root.innerHTML = '';
  const width = Math.max(320, Math.min(document.documentElement.clientWidth - 16, 1280));
  try {
    const previewer = init(root, { width, height: Math.round((width * 9) / 16), mode: 'list' });
    await previewer.preview(event.data.data);
    post({ type: 'done', slides: previewer.slideCount });
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
});

post({ type: 'ready' });
