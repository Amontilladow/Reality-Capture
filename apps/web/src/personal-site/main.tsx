import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { PersonalSiteApp } from './PersonalSiteApp';
import '../fonts.css';
import '../fonts-app.css';
import '../index.css';

// Entry for the standalone personal website build (vite.personal.config.ts -> dist-personal/). Nothing from the
// M4OS app shell (sign-in, service worker, install prompt, assistant tools) is imported here.
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <PersonalSiteApp />
    </BrowserRouter>
  </React.StrictMode>,
);
