import { publishedPages } from '../marketing/pages';
import { USER_KEY } from '../store/auth.store';

// The silent session refresh (POST /auth/refresh) re-establishes a signed-in
// user's session after a full page load. It is pointless for an anonymous
// visitor on a public marketing page: it sends an API request on every crawl
// and first visit, and on production would put the API on the critical path of
// pages that must work without it. This module decides when the refresh can be
// skipped. The rule is deliberately narrow:
//
//   skip  = a published marketing page (marketing/pages.ts) AND this browser
//           has no session hint (never signed in, or signed out since).
//   run   = everything else: auth pages, private routes, token links, 404s,
//           and marketing pages visited by a browser that holds a session
//           (so a signed-in user opening "/" is still sent into the app).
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

export function hasSessionHint(): boolean {
  try {
    return localStorage.getItem(USER_KEY) !== null;
  } catch {
    // Storage blocked: fall back to the previous behaviour (refresh).
    return true;
  }
}

export function shouldBootstrapSession(pathname: string, sessionHint: boolean = hasSessionHint()): boolean {
  return !(isPublicMarketingPath(pathname) && !sessionHint);
}
