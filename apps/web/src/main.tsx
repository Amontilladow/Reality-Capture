import React, { Suspense, lazy } from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { queryClient } from './lib/query-client';
import { ToastViewport } from './components/ui/Toast';
import App from './App';
import { AppUpdate } from './components/AppUpdate';
import { installChunkErrorReload } from './lib/app-update';
import { installButtonRipple } from './lib/button-ripple';
import { installCardSpotlight } from './lib/card-spotlight';
import { registerWebMcpTools } from './lib/webmcp';
import { startInstallPromptCapture } from './lib/pwa-install';
import './fonts.css';
import './index.css';

// The confirm dialog (with its animated icons) is only needed once someone is asked to confirm something, so it
// loads in its own chunk after the first paint instead of with every page (homepage speed, 26 Dec 2026).
const ConfirmHost = lazy(() => import('./components/ui/ConfirmHost').then((m) => ({ default: m.ConfirmHost })));

// Public marketing pages ship prerendered HTML inside #prerender (see
// scripts/prerender.mjs) so crawlers and link previews get real text without
// running JavaScript. It stays visible until React has painted its own
// A page left open across a release can ask for code the new release no
// longer has; reload onto the new release instead of going blank.
installChunkErrorReload();

// Public marketing pages ship prerendered HTML inside #prerender (see
// scripts/prerender.mjs) so crawlers and link previews get real text without
// running JavaScript. It stays visible until React has painted its own
// content into #root, then is removed so nothing is shown twice.
const prerendered = document.getElementById('prerender');
if (prerendered && prerendered.childNodes.length > 0) {
  const rootEl = document.getElementById('root')!;
  const observer = new MutationObserver(() => {
    if (rootEl.childNodes.length > 0) {
      prerendered.remove();
      observer.disconnect();
    }
  });
  observer.observe(rootEl, { childList: true });
}

installButtonRipple();
installCardSpotlight();

// Keep the browser's install offer for the Install M4OS app button (lib/pwa-install.ts); it can arrive before the
// Projects page has painted.
startInstallPromptCapture();

// WebMCP tools for AI agents in the browser, public marketing pages only (lib/webmcp.ts).
registerWebMcpTools();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
        <AppUpdate />
        <ToastViewport />
        <Suspense fallback={null}><ConfirmHost /></Suspense>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);
