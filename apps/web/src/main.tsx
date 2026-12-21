import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { queryClient } from './lib/query-client';
import { ToastViewport } from './components/ui/Toast';
import { ConfirmHost } from './components/ui/ConfirmHost';
import App from './App';
import { AppUpdate } from './components/AppUpdate';
import { installChunkErrorReload } from './lib/app-update';
import './fonts.css';
import './index.css';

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

const start = () => ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
        <AppUpdate />
        <ToastViewport />
        <ConfirmHost />
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);

// PREVIEW ONLY (branch redesign-preview): sample data instead of the API.
if (import.meta.env.VITE_PREVIEW_MOCK === '1') {
  void import('./preview/mock-api').then(({ installMockApi }) => { installMockApi(); start(); });
} else {
  start();
}
