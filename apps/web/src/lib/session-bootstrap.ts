import { publishedPages } from '../marketing/page-registry';
import { USER_KEY } from '../store/auth.store';

// The silent session refresh (POST /auth/refresh) re-establishes a signed-in
// user's session after a full page load. It is pointless for an anonymous
// visitor on a public marketing page: it sends an API request on every crawl
// and first visit, and on production would put the API on the critical path of
// pages that must work without it. This module decides when the refresh can be
// skipped. The rule is deliberately narrow:
//
//   skip  = a published marketing page (marketing/page-registry.ts) AND this browser
//           has no session hint (never signed in, or signed out since).
//   skip  = a share-token link page (/rfi/external/:token,
//           /progress-report/:token, /documents/external/:token), always, with
//           or without a session hint. Those pages never read the auth store,
//           and their public endpoints ignore any bearer token and answer
//           404/403, never 401, so a refresh there is pure noise (and rotates
//           a signed-in visitor's refresh cookie for nothing). Token
//           validation, expiry and authorization are server-side and untouched.
//   run   = everything else: auth pages, private routes, 404s, and marketing
//           pages visited by a browser that holds a session (so a signed-in
//           user opening "/" is still sent into the app).
//
// The hint is the same localStorage record the auth store already keeps
// (eos.user). It is removed on sign-out and on a failed refresh, so it can go
// stale only in the safe direction: a stale hint costs one refresh call.

function normalisePath(pathname: string): string {
  const path = pathname.split(/[?#]/)[0] || '/';
  return path.length > 1 ? path.replace(/\/+$/, '') : '/';
}

export function isPublicMarketingPath(pathname: string): boolean {
  const path = normalisePath(pathname);
  return publishedPages().some((page) => page.path === path);
}

// A token page is exactly <prefix>/<one segment>; "/rfi/external" alone or a
// deeper path is not a token link and keeps the normal behaviour.
const TOKEN_LINK = /^\/(rfi\/external|progress-report|documents\/external)\/[^/]+$/;

export function isTokenLinkPath(pathname: string): boolean {
  return TOKEN_LINK.test(normalisePath(pathname));
}

export function hasSessionHint(): boolean {
  try {
    return localStorage.getItem(USER_KEY) !== null;
  } catch {
    // Storage blocked: fall back to the previous behaviour (refresh).
    return true;
  }
}

export function shouldBootstrapSession(pathname: string, sessionHint: boolean = hasSessionHint()): boolean {
  if (isTokenLinkPath(pathname)) return false;
  return !(isPublicMarketingPath(pathname) && !sessionHint);
}

// Web-vitals telemetry is off for anonymous visitors on public marketing
// pages only. Token links, auth pages and the application keep it.
export function shouldCollectTelemetry(pathname: string, sessionHint: boolean = hasSessionHint()): boolean {
  return !(isPublicMarketingPath(pathname) && !sessionHint);
}
