# M4OS SEO: Production Release Review

Date: 3 December 2026. Canonical host: `https://www.m4os.com` (unchanged). HSTS: `max-age=31536000; includeSubDomains`, no preload (unchanged).
Status: prepared for the owner's decision. Nothing has been pushed, merged, deployed or synchronized. No DNS, canonical, HSTS, Render or production configuration was changed.

Baseline update (3 Dec 2026, 15:10 Dubai): production `origin/main` is now `94cb7591c72ce9437f3afcd8d1918a2dc26e8cae` (PR #224, migration 106, confirmed deployed by the owner). The candidate has been merged forward onto it locally (merge commit `9f706f6`, no conflicts, no migration file in the SEO diff). Every `9a55688` reference below that describes a production baseline now means 94cb759; the rollback targets in R1 and R3 are already changed to 94cb759, because rolling back to 9a55688 would remove the migration 106 code. Re-run results on the merged candidate: web 330/330, API 1,615 passed (134 suites; 3 suites skipped because they need PostgreSQL, one more than before: the new migration 106 spec from main), tsc clean for web and API, verifier 113/113, and the render.yaml impact comparison against 94cb759 shows only `engineeringos-web` routes and headers changing (no API, AI, IFC, Qdrant, Redis or environment-variable change).

## 1. Exact commits

Release candidate branch `seo/release-candidate` (local only), code HEAD `907d938d7c8b7d48f959f83b5e718212bcfc547c` (the commit that adds this document follows it and changes documentation only), on top of production `origin/main` `9a556884b6a46a71e4d7076ebc41946ef91a1f14` (PR #223, live on web, API, AI and IFC services per Render deploy records).

| Commit | Content |
|---|---|
| df7b968 .. 5affc68, 09f0921, d5d0755 | Phase 1: prerendered public pages, generated robots.txt and sitemap.xml, per-page canonical and JSON-LD, 404 and app-shell pages, crawler policy, docs, preview Blueprint |
| 066f178, f5e6858 | Skip session refresh on anonymous marketing pages, mobile menu, noindex for /404.html |
| d9d905d | Self-hosted fonts, Plex Mono only inside the app |
| 6204639 | Token-link refresh skip, telemetry gate, `/workforce` rewrite, www docs (the content of the verified preview) |
| 1041c7a | Merge of `origin/main` 9a55688 (see section 2.3) |
| 907d938 | Google Calendar OAuth return fix |

The original local branch `seo/phase1-public-marketing` (6204639, based on 76602ba) is untouched. The verified preview is scratch commit `5f38590c77945ce6ce2164c986da5f240d66201a` (content of 6204639), Render deploy `dep-dc8jukec6qcc73f8s800`.

Changed files versus production (`git diff origin/main..HEAD`): 69 files, 3,727 insertions, 192 deletions (55 added, 12 modified, 1 deleted, 1 renamed).
1. API (2): `calendar-integration.controller.ts` (redirect target), new `calendar-callback-redirect.spec.ts`.
2. Web application: `index.html`, `package.json`, `App.tsx`, `main.tsx`, `lib/web-vitals.ts`, `store/auth.store.ts`, `store/theme.store.ts`, `pages/PublicLandingPage.tsx`, `pages/WorkforcePage.tsx`; new `lib/session-bootstrap.ts`, `lib/use-session-bootstrap.ts`, `lib/use-web-vitals-gate.ts`, `lib/use-app-fonts.ts`, `components/LegacyWorkforceRedirect.tsx`, `fonts.css`, `fonts-mono.css`, five font files plus two OFL licences, `marketing/*` (pages, seo, layout, routes, company, usePageMeta), `pages/marketing/*`, `prerender/entry.tsx`.
3. Build: `scripts/prerender.mjs`, `scripts/verify-seo-build.mjs`; deleted `public/sitemap.xml` (now generated).
4. Infrastructure: `render.yaml` (web static-site block only).
5. Tests (new or extended): session-bootstrap, token-links, useWebVitalsGate, web-vitals, useAppFonts, fonts, MarketingLayout, seo, routes, api-links, App.workforce-redirect, WorkforcePage.calendar-return, API calendar-callback-redirect.
6. Docs: `docs/seo/*` (this file, CHANGE_SUMMARY, HOSTNAME_TEST_PLAN, DUPLICATE_HOST_RISK_ASSESSMENT, and others), `docs/seo/evidence/*` kept as history.
No migration, dependency or lockfile change; the API block of `render.yaml` is byte-identical to production, so a Blueprint sync will not touch the API, AI or IFC services.

## 2. Production versus preview differences

### 2.1 Production (main 9a55688) versus verified preview (5f38590)

| Area | Production today | Release candidate and preview |
|---|---|---|
| Routing | Catch-all `/* -> /index.html`: every URL returns 200 | 18 explicit rewrites, no catch-all; unknown URLs get a real 404 (`404.html`) |
| Public pages | `/` only, client-rendered landing page | `/` and `/product` prerendered (content in the initial HTML); `/about` is an unpublished draft (404) |
| Headers | Global security headers, HSTS, `/assets` immutable | Same, plus `X-Robots-Tag: noindex, nofollow` on every private route, `/app-shell.html`, `/404.html` |
| Canonical | Single static canonical for every URL (`https://www.m4os.com/`) | Per-page self-canonical (www); none on private pages or 404 |
| JSON-LD | Static Organization and SoftwareApplication in `index.html`, served on every URL | Same two blocks on `/`, plus product page data; absent on private pages |
| Sitemap | Static, `/` only | Generated, `/` and `/product` with lastmod |
| robots.txt | Static: one group, allow-list plus `Disallow: /`, Sitemap line | Generated: search crawlers, user-directed fetchers, training crawlers blocked, Sitemap line; render resources allowed (see 2.3) |
| Fonts | Google Fonts (third-party requests on every page) | Self-hosted Outfit; IBM Plex Mono loaded only inside the app |
| Session refresh | `/auth/refresh` on every page load | Skipped for anonymous visitors on marketing pages and for all token-link pages |
| Telemetry | Web-vitals POST from every page | Not sent for anonymous visitors on marketing pages; kept for app, auth and token routes |
| Navigation | No mobile menu on the landing page | Disclosure menu on marketing pages |
| `/app-shell.html`, `/404.html` | 404 | 200 with noindex (never indexable) |
| HSTS, CSP, other security headers, www canonical | Unchanged | Unchanged |

### 2.2 Release candidate (907d938) versus verified preview (5f38590)

Not yet on the preview, listed so the owner can decide whether to re-verify on Render first:
1. Merge with production main (2.3).
2. robots.txt allows render resources (2.3).
3. API redirect to `/projects/workforce`; web `/workforce` compatibility redirect; Workforce page opens on the schedule tab when `?calendar=` is present (section 4).
4. Verifier and test changes only (no runtime effect).

### 2.3 Differences found by merging current production main

Production main moved after the branch was cut (PR #223). Two files overlapped:
1. `apps/web/index.html`: main's earlier Phase 1 had added a static www canonical, OG tags and JSON-LD. Resolved in favour of the prerendered per-page head; the same values are now generated from `marketing/pages.ts` (www). Verified identical canonicals and JSON-LD URLs.
2. `render.yaml`: auto-merged; main added three API environment variables (PROJECT_ACCESS_MODE, API_KEY_PROJECT_SCOPE_MODE, SESSION_FRESHNESS_DB_CHECK) in the API block; the web block changes are ours only.
3. Static `public/sitemap.xml` from main is removed (generated at build, single source of truth). `public/favicon.ico` from main is kept.
4. Defect found and fixed: main's robots.txt allows `/assets/`, favicons, manifest, OG image, logo and hero images so that crawlers can render the allowed page; the branch's generated robots.txt dropped them. Restored via `PUBLIC_RESOURCES` for search and retrieval crawlers only (training crawlers stay blocked everywhere). Verifier now asserts every resource is fetchable and private paths stay blocked.

## 3. Real HTTP 404 instead of soft 404: expected effect

Today every unknown URL returns 200 with the app. After release it returns HTTP 404 with a static noindex "Page not found" page (links to `/` and the stylesheet only).
1. Search: soft-404 reports in Search Console should clear; junk or mistyped URLs stop being treated as pages; no effect on `/` and `/product`. HTML is cached by Cloudflare for up to 5 minutes (`s-maxage=300`), so a stale 200 can persist that long after the change.
2. Users: a full page load of a URL that is not an application route used to land signed-in users on `/projects` (client-side catch-all). It now shows the 404 page. Client-side navigation inside the running app is unchanged (the in-app `*` route still redirects). Old bookmarks to removed or never-existing paths are the only affected group.
3. Links the product itself creates are all covered: 53 App.tsx routes and the 7 URL patterns the API emits (share links, password reset, OAuth returns) are tested to resolve (`api-links.test.ts`, verifier, 58-URL browser sweep).
4. Monitoring: watch 404 counts by path in Cloudflare analytics for the first week; any recurring legitimate path gets a rewrite rule.
5. Reversible in one step (section 7, R1).

## 4. Google Calendar OAuth redirect (fixed)

Cause: the API callback redirected to `/workforce?calendar=<outcome>`, which is not an application route (the page is `/projects/workforce`). The browser fell through to the catch-all, was redirected to `/projects`, and the outcome was lost. Separately, the outcome banner lives in the schedule tab while the page opened on the activity tab.
Fix (state and query preserved; the signed state is still verified server-side before any redirect and a tampered state still only reaches a fixed route on the configured frontend):
1. API: redirect to `/projects/workforce?calendar=<outcome>`. The personal-calendar flow (`/projects/my-calendar?calendar=...&provider=google_calendar`), Gmail and Outlook callbacks were already correct.
2. Web: `/workforce` redirects to `/projects/workforce`, preserving the whole query string and hash. This covers callbacks in flight during the release, in either deploy order, and old bookmarks.
3. Web: Workforce page opens on the schedule tab when `?calendar=` is present.
Tests: API spec (connected, declined, failed, missing code or state, thrown error, tampered state, both flows); contract test that every API-emitted URL resolves to a route (it fails if the API ever emits `/workforce` again); App-level routing tests (signed in: connected, declined, failed, extra parameters and hash preserved; signed out: goes to `/login` and remembers the target with its query); page test (banner for each outcome; mutation check confirms it fails without the change); real-browser run against a server that emulates the callback: signed-in connected, declined and failed show the banner on `/projects/workforce`, legacy `/workforce?calendar=connected` ends on the same page with the banner, the personal-calendar flow lands on `/projects/my-calendar`, signed-out lands on `/login`.

## 5. Tests and results

| Check | Result |
|---|---|
| Web vitest (release candidate) | 50 files, 330 tests passed |
| API jest | 134 suites passed (1,615 tests); 2 suites and 243 tests skipped because they need a real PostgreSQL, which this environment does not have (the production release baseline ran them) |
| Build verifier (emulates Render routing and headers from render.yaml) | 113/113 checks |
| Typecheck, web and API | clean |
| Real-browser sweep (WebKit engine, production bundle, local server that reads routes and headers from render.yaml) | below |
| Public routes `/`, `/product`, `/product/` | 200; www canonical; index, follow; JSON-LD www; 0 refresh, 0 telemetry, 0 API calls |
| Private routes | 58 URLs (53 routes with parameters filled plus OAuth, reset and invitation URLs with query strings): all 200, app shell, noindex header and meta, no canonical |
| Token links | 9 cases (valid, expired 403, invalid 404 on RFI, progress report, document): correct states, 0 refresh calls; also 0 for a signed-in browser |
| OAuth callbacks | section 4 |
| Unknown URLs | `/does-not-exist`, `/about`, `/product/nope`, `/workforce/x`, `/assets/missing.js`, `/wp-login.php`: 404; `/404.html` and `/app-shell.html` direct: 200 with noindex |
| Telemetry | anonymous `/` and `/product`: 0; app, auth and token routes: sent; anonymous `/` then Sign in: one late start (CLS and INP only) |
| Sitemap, robots.txt | exactly two www URLs; Sitemap line www; render resources allowed for search crawlers |

The earlier live-preview verification (57 routes, token links, 404s, headers, mobile menu on real Render) was run on 5f38590 and is in `claude/m4os-seo-preview-deploy-verification-2026-12-03.md`.

## 6. Render Blueprint synchronization

### 6.1 Auto-sync status (production)
1. The production Blueprint ID is not recorded in the repository or project documents, and the available Render tools cannot list Blueprints, so the auto-sync flag could not be read directly. Owner to confirm in the Dashboard (Blueprints, auto-sync setting).
2. Strong evidence that auto-sync is ON: after the 3 December merge (commit deploy created 08:48:21 UTC) the API received a second deploy with trigger `blueprint_sync` created at 08:48:24, three seconds later. The web service had only a `new_commit` deploy (a static site's routes and headers change through the Blueprint, not through a deploy).
3. The preview Blueprint (`exs-dc8bkvtg1s2s739bl370`) has auto-sync off and needed a manual plan and approval for the `/workforce` rule; production may differ.

### 6.2 The exact configuration change (service `engineeringos-web`, `srv-d9jlabv41pts73csuhd0`)
Only the static-site block of `render.yaml` differs from production. A sync would produce:
1. UpdateRoutes. Before: one rule, `/* -> /index.html`. After: 18 rewrites: `/product -> /product/index.html`; `/login`, `/forgot-password`, `/reset-password`, `/accept-invitation`, `/signup`, `/register-company`, `/pending-approval`, `/notifications`, `/workforce`, `/rfi`, `/rfi/*`, `/progress-report`, `/progress-report/*`, `/documents`, `/documents/*`, `/projects`, `/projects/*`, each `-> /app-shell.html`.
2. UpdateHeaders. Existing headers unchanged (CSP, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Strict-Transport-Security `max-age=31536000; includeSubDomains`, Permissions-Policy, `/assets/*` immutable). Added: `X-Robots-Tag: noindex, nofollow` on `/login`, `/forgot-password`, `/reset-password`, `/accept-invitation`, `/signup`, `/register-company`, `/pending-approval`, `/notifications`, `/workforce`, `/app-shell.html`, `/404.html`, `/rfi`, `/rfi/*`, `/progress-report`, `/progress-report/*`, `/documents`, `/documents/*`, `/projects`, `/projects/*`.
3. No change to the API, AI, IFC or Qdrant services, environment variables, domains or plans. HSTS value is unchanged.
A real plan (plan_blueprint) was deliberately not generated for production, because creating a sync record there is outside this review's authorization; the diff above is computed from `render.yaml`. The plan should be generated and compared against this list immediately before approval.

### 6.3 Ordering hazard (important)
The new routes send private paths to `/app-shell.html`, a file that exists only in the new build. If the Blueprint syncs (seconds after merge, with auto-sync on) before the new web build is live (about 90 seconds; last release: merge 08:48:21, web live 08:49:56), full page loads of `/login`, `/projects/...`, token links and every other private route would return 404 for roughly that window. Client-side navigation already in progress is unaffected, and `/`, `/product` and static files are not affected. The reverse order (new build, old catch-all routes) is safe: everything works, with a brief flash of the prerendered home content on app routes.
Recommended handling: Option A below. Option B accepts the window.

## 7. Deployment sequence (needs the owner's authorization at each gate)

Gate 0, before anything: owner decides (a) whether to re-verify candidate 907d938 on the preview first (recommended: sync to the scratch repo, redeploy the preview, approve its Blueprint plan, re-run the read-only checks; this also settles item 9.3), and (b) Option A or B.
1. Confirm in the Dashboard that the production environment variables PROJECT_ACCESS_MODE, API_KEY_PROJECT_SCOPE_MODE and SESSION_FRESHNESS_DB_CHECK still equal log, log, all (nothing in this release touches them).
2. Option A (recommended): owner pauses auto-sync on the production Blueprint.
3. Push `seo/release-candidate`, open a PR against `main`, review CI.
4. Merge. Web builds (about 1.5 minutes) and the API deploys (pre-deploy migration step should log only "107 already applied"; no migration is in this release).
5. Verify the new build is live before touching routing: `https://www.m4os.com/app-shell.html` and `/404.html` return 200 (they are 404 on the old build), `robots.txt` and `sitemap.xml` are the new generated files, `/product` returns 200.
6. Plan the Blueprint sync, check that the plan equals section 6.2 and touches only `engineeringos-web`, then approve. Routes and headers apply without a deploy.
7. Run the post-deploy checks below. Re-enable auto-sync.
8. Option B instead: skip steps 2 and 5-6 (the sync happens by itself after the merge), accept the possible window in 6.3, and run the checks as soon as both have finished.
Post-deploy checks (read-only, on www.m4os.com): `/`, `/product` 200 with canonical www, no X-Robots-Tag, no refresh or telemetry request in the browser network panel; a sample of private deep links 200 with `X-Robots-Tag: noindex, nofollow`; one RFI, progress-report and document token link; `/does-not-exist` 404; `/login/`, `/projects/` and `/notifications/` (trailing slash, see 9.3); `robots.txt`, `sitemap.xml`; HSTS header unchanged; sign in and open `/projects`; start the Google Calendar connect flow with a test account and confirm the return banner. Then in Search Console submit the sitemap and inspect `/` and `/product`; monitor Cloudflare 404 counts by path for a week.

## 8. Rollback procedure

Principle: routing first, code second. The new build works with the old catch-all, but the old build does not work with the new routes.
R1. Routing problem (private routes or legitimate URLs returning 404): restore the previous `routes` and `headers` blocks of the web service (revert only the `render.yaml` hunk in a small PR, or sync the Blueprint from the previous commit 94cb759). Effect is immediate and needs no build. The new build keeps working under the catch-all.
R2. Full rollback of the web release: do R1 first, then revert the release merge (a new web build of the previous code). Never roll the static site back to the previous deploy before R1, because the old build has no `/app-shell.html`.
R3. API: the only API change is a redirect target. Revert it, or redeploy 94cb759. No migration, data or configuration change is involved, nothing to undo in the database. If the API is reverted but the web release stays, in-flight callbacks to `/workforce` are still handled by the web compatibility redirect.
R4. After any rollback: purge the Cloudflare HTML cache for www.m4os.com (HTML is cached up to 5 minutes), then re-run the post-deploy checks.
R5. Search engines: nothing here is irreversible. 404s are recrawled; the sitemap and robots.txt revert with the build.

## 9. Outstanding risks and limitations

1. Safari (real, macOS or iOS) and Firefox are UNVERIFIED. The only extra engine tested is WebKitGTK, which is a WebKit engine, not Safari. Chrome-family behaviour was verified through the built-in browser on the preview (release 5f38590) only.
2. Production auto-sync flag not read directly (6.1); the ordering hazard (6.3) depends on it.
3. Trailing-slash variants of exact rewrites (`/login/`, `/forgot-password/`, `/notifications/`, and similar) are unverified on real Render. `/product/` is verified (200). The previous catch-all served these URLs; the local emulation does not model Render's slash handling. Check on the preview before merge; if any returns 404, add explicit `<path>/` rewrites (not prepared as code, to avoid guessing).
4. Release candidate 907d938 is verified locally (tests, verifier, real-browser run) but not on real Render; the preview runs 5f38590. The robots.txt resources, the merge and the OAuth changes are therefore not yet seen on Render.
5. Live probes of www.m4os.com were not possible from this environment; the production side of the comparison is main 9a55688 and Render deploy records, not live HTTP responses.
6. Token pages were tested against simulated API responses (200, 403 LINK_EXPIRED, 404 LINK_INVALID taken from the backend code), and the OAuth callback against an emulated API redirect plus the real controller spec; no real Google round trip or real API was involved.
7. API tests that need PostgreSQL (243) did not run in this environment; the changed API code is a single redirect URL, covered by the new spec.
8. Not tested: real crawlers, Cloudflare bot and WAF behaviour for the allowed crawlers, Google Rich Results and schema validators, Search Console, Core Web Vitals in the field, telemetry request contents on authenticated routes.
9. Behaviour changes to accept: unknown URLs now 404 (section 3); no web-vitals samples from anonymous marketing visitors (intended); the duplicate host `engineeringos-web.onrender.com` is still reachable (canonical to www mitigates; disabling is a separate owner action, not part of this release).
10. Unchanged and still open, outside this release: production database-role isolation gap, PROJECT_ACCESS_MODE enforcement, held migrations 106 and 108, Amazonbot and AI-training signal decisions, legal launch blockers, preview cleanup.
