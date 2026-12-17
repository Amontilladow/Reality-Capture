import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { isPublicMarketingPath } from '../session-bootstrap';

// IBM Plex Mono is used only for technical labels inside the application. It
// is loaded on demand, as a separate CSS chunk, the first time the visitor is
// on any route that is not a published public marketing page. Public pages
// therefore ship no mono @font-face declaration and make no mono request.
let monoRequested = false;

// Indirection so tests can observe the on-demand import.
export const fontLoaders = { mono: () => import('../../fonts-mono.css') };

export function resetMonoFontRequest(): void {
  monoRequested = false;
}

export function loadMonoFont(): void {
  if (monoRequested) return;
  monoRequested = true;
  void fontLoaders.mono().catch(() => {
    monoRequested = false; // retry on the next navigation; falls back to system monospace meanwhile
  });
}

export function shouldLoadMonoFont(pathname: string): boolean {
  return !isPublicMarketingPath(pathname);
}

export function useAppFonts(): void {
  const { pathname } = useLocation();
  useEffect(() => {
    if (shouldLoadMonoFont(pathname)) loadMonoFont();
  }, [pathname]);
}
