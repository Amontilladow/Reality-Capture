// The sign-in page is a chunk of its own (App.tsx), so the public pages don't carry it. The chunk is fetched as
// soon as a visitor shows intent (pointer over, focus on, or touch of a "Sign in" link), which is enough head
// start for it to open without a wait, and costs nothing for visitors who never sign in.

let started = false;

export function prefetchSignIn(): void {
  if (started) return;
  started = true;
  void import('../pages/auth/Login').catch(() => { started = false; });
}

/** Props for a link to /login: start fetching the sign-in page on intent. */
export const signInIntent = { onPointerEnter: prefetchSignIn, onFocus: prefetchSignIn, onTouchStart: prefetchSignIn } as const;
