// Personal entry point (owner's spec, 27 Dec 2026): moe.m4os.com opens THIS app, with the same sign-in, the same
// accounts and the same API. Nothing here grants anything: it only decides where "/" sends someone on that host.
// The owner area itself stays guarded by the API (PlatformOwnerGuard), so a non-owner who signs in there simply
// lands on their usual projects page.
//
// Off until VITE_OWNER_ENTRY_HOST is set in the web build (e.g. "moe.m4os.com"). See docs/platform-owner-profile.md
// for the DNS, Render and ALLOWED_ORIGINS steps that must come first.

/** Where the owner lands: the About the Developer tab of Future updates, while the feature is in review. */
export const OWNER_HOME = { pathname: '/projects/future-updates', search: '?tab=about' } as const;

export function configuredOwnerEntryHost(raw: string | undefined = import.meta.env.VITE_OWNER_ENTRY_HOST): string | null {
  const host = (raw ?? '').trim().toLowerCase();
  // A bare host name only: no scheme, port, path or wildcard.
  return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(host) ? host : null;
}

export function isOwnerEntryHost(hostname: string, configured: string | null = configuredOwnerEntryHost()): boolean {
  return !!configured && hostname.trim().toLowerCase() === configured;
}

export type OwnerEntryTarget =
  | { kind: 'login'; from: typeof OWNER_HOME }
  | { kind: 'owner-home' }
  | { kind: 'projects' }
  | { kind: 'wait' };

/** What "/" does on the personal host. `isOwner` is undefined while the (presentation-only) owner check loads. */
export function ownerEntryTarget(signedIn: boolean, isOwner: boolean | undefined): OwnerEntryTarget {
  if (!signedIn) return { kind: 'login', from: OWNER_HOME };
  if (isOwner === undefined) return { kind: 'wait' };
  return isOwner ? { kind: 'owner-home' } : { kind: 'projects' };
}
