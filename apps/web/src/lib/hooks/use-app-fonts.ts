import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { isPublicMarketingPath } from '../session-bootstrap';

// Two typefaces (Direction 1, 20 Dec 2026): Manrope is the brand face for the
// public website, the sign-in pages and every heading; Inter is the
// application face for UI, tables, drawing numbers and records.
//
// Inter is loaded on demand, as a separate CSS chunk, the first time the
// visitor is on any route that is not a published public marketing page.
// Public pages therefore ship no Inter @font-face declaration and make no
// Inter request.
//
// The hook also marks the document with data-surface="app" on application
// routes (index.css switches the body text to Inter there) and "site" on the
// public and sign-in pages, which keep Manrope throughout.
let appFontRequested = false;

// Indirection so tests can observe the on-demand import.
export const fontLoaders = { app: () => import('../../fonts-app.css') };

export function resetAppFontRequest(): void {
  appFontRequested = false;
}

export function loadAppFont(): void {
  if (appFontRequested) return;
  appFontRequested = true;
  void fontLoaders.app().catch(() => {
    appFontRequested = false; // retry on the next navigation; falls back to the system face meanwhile
  });
}

export function shouldLoadAppFont(pathname: string): boolean {
  return !isPublicMarketingPath(pathname);
}

// The sign-in and sign-up screens belong to the website, not the app.
const SITE_ROUTES = /^\/(login|signup|forgot-password|reset-password|accept-invitation|register-company)\/?$/;

export function surfaceFor(pathname: string): 'site' | 'app' {
  return isPublicMarketingPath(pathname) || SITE_ROUTES.test(pathname) ? 'site' : 'app';
}

export function useAppFonts(): void {
  const { pathname } = useLocation();
  useEffect(() => {
    if (shouldLoadAppFont(pathname)) loadAppFont();
    document.documentElement.setAttribute('data-surface', surfaceFor(pathname));
  }, [pathname]);
}
