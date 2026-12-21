# SEO Phase 1 (Stages 1 and 2): Change Summary for Review

Branch: `seo/phase1-public-marketing` (local commit only; not pushed, not deployed). Base: `main` at 76602ba. Date: 2 December 2026.

No production deployment, DNS, infrastructure, authentication or permission changes were made. The only deployment-affecting file is `render.yaml` (routing and headers for the static web service); it takes effect only if this branch is merged and deployed, which requires your approval.

## 1. What changed, file by file

1. `apps/web/scripts/prerender.mjs` (new). Purpose: post-build step that produces crawlable static HTML for the public pages from the same React components users see, plus `app-shell.html`, `404.html`, `robots.txt` and `sitemap.xml`. Benefit: crawlers and link previews receive real text and metadata without running JavaScript. Risk: build now depends on Vite's SSR loader; a failure fails the build loudly rather than shipping a bad site.
2. `apps/web/package.json`. `build` now ends with `node scripts/prerender.mjs`. Render's existing build command (`pnpm --filter web build`) picks it up with no dashboard change.
3. `apps/web/src/marketing/pages.ts` (new). Single registry of public pages (home, platform overview, draft About). Drives robots.txt, sitemap, canonical URLs, titles and structured data so they cannot drift apart.
4. `apps/web/src/marketing/seo.ts` (new). Pure builders for robots.txt, sitemap, JSON-LD and the three HTML shells.
5. `apps/web/src/marketing/company.ts` (new). Official company details, all `null` placeholders. Nothing is invented; null values are never emitted into structured data.
6. `apps/web/src/marketing/MarketingLayout.tsx`, `usePageMeta.ts`, `routes.tsx` (new). Shared header and footer with crawlable links; keeps title, description, canonical and robots correct on client-side navigation; component map for the prerenderer.
7. `apps/web/src/pages/PublicLandingPage.tsx` (rewritten). New positioning (engineering and construction technology platform, site documentation and BIM coordination), a "what it is and is not" section, and a five-question FAQ. The capability and workflow copy is unchanged from the previously public page. No new module claims.
8. `apps/web/src/pages/marketing/ProductPage.tsx` (new, indexable) and `AboutPage.tsx` (new, DRAFT: noindex, in no sitemap, linked from nowhere, with placeholders).
9. `apps/web/index.html`. The hard-coded title, description and Open Graph block became a replaceable marker block, and the body gained a `#prerender` outlet. The inline theme script and fonts are untouched.
10. `apps/web/src/main.tsx`. Removes the prerendered snapshot once React has painted its own content, so nothing shows twice.
11. `apps/web/src/App.tsx`. Adds the two public marketing routes only. No auth or route-protection logic changed.
12. `apps/web/src/store/theme.store.ts`. One guard (`typeof document === 'undefined'`) so the module can load during prerendering. No browser behaviour change.
13. `apps/web/public/robots.txt` (deleted). Now generated at build time.
14. `render.yaml` (web service only). Removes the `/*` catch-all rewrite that returned 200 for every URL. Adds explicit rewrites for the prerendered pages and for every private app route (to the noindex shell), so unknown URLs get a real 404. Adds `X-Robots-Tag: noindex, nofollow` on private prefixes. All existing security headers and caching rules are unchanged.
15. `apps/web/src/marketing/seo.test.ts`, `routes.test.ts` (new tests). The second one fails CI if a route is added to `App.tsx` without a matching `render.yaml` rewrite, which is the main way this change could break real users.
16. `apps/web/scripts/verify-seo-build.mjs` (new). Repeatable verification of the built output (see section 3).
17. `docs/seo/` (new). This summary, the feature verification matrix, and before/after evidence.

## 2. Crawler policy as implemented

1. Allowed on the public pages only: Googlebot, Bingbot, OAI-SearchBot, Claude-SearchBot.
2. Not enabled (Disallow everywhere): GPTBot, ClaudeBot, Google-Extended. Indexing and training are separate rules.
3. Every other crawler (the `*` group) gets the same public pages and nothing else. Consequence to be aware of: user-directed fetchers such as Claude-User, ChatGPT-User and Perplexity-User, and other crawlers not named, fall under this group. Other training crawlers (for example CCBot, Applebot-Extended, Meta-ExternalAgent, Bytespider) are NOT blocked by name; decide whether to add them.
4. Default is deny: private areas are never listed; the final `Disallow: /` covers them. Application routes also carry noindex (meta and header) as defence in depth. Note that a crawler that obeys Disallow never sees the noindex, which is why robots.txt remains the primary control.

## 3. Verification: before and after

Evidence is in `docs/seo/evidence/`.

| Check | Before (main) | After (this branch) |
|---|---|---|
| `<h1>` in raw HTML of `/` | 0 | 1 |
| Visible words in raw HTML of `/` | 67, no product copy | about 720 words on `/` and about 360 on `/product` (the check requires 150 or more) |
| Structured data | none | Organization, WebSite, SoftwareApplication on `/`; BreadcrumbList on `/product`; all parse; no ratings, reviews, offers, address or phone |
| robots.txt | `Disallow: /` with `Allow: /$` for all bots | Per-bot groups as in section 2, generated from the page registry |
| sitemap.xml | none | 2 canonical URLs (`/`, `/product`); draft `/about` excluded |
| Unknown URL status | 200 (catch-all) | 404 with a noindex page and no scripts |
| Private routes | shared the indexable shell and canonical | noindex shell, noindex header, no canonical, no marketing content |

Tests run and results:

1. `scripts/verify-seo-build.mjs`: 65 of 65 checks pass against the built `dist/`. It covers: robots evaluation per user agent for the public and private paths, sitemap well-formedness and per-URL checks, status codes for 16 valid and invalid URLs, private-route noindex, raw HTML content, JSON-LD parsing, and the draft page's exclusion. IMPORTANT: routing is EMULATED locally from `render.yaml`; it is not Render.
2. Unit tests: 14 new tests pass; the full web suite is 219 of 219 passing; `tsc` typecheck clean; lint has 0 errors (3 warnings, none in new code).
3. Real browser (headless Google Chrome against the emulated server): with JavaScript disabled the page shows the H1 and title; with JavaScript the prerendered snapshot is replaced cleanly with one `<h1>` and no page errors; client-side navigation to `/product` updates title and canonical; `/login` carries noindex; `/projects` redirects to `/login` when signed out; an unknown URL returns 404.

## 4. Crawler testing: tested versus untested

Do not treat any of the untested items as verified.

TESTED (locally, against the build output): the robots.txt rules evaluated per user agent token with a written RFC 9309 matcher (longest match, `*`, `$`) for Googlebot, Bingbot, OAI-SearchBot, Claude-SearchBot, GPTBot, ClaudeBot, Google-Extended and an unnamed bot; raw HTML content and metadata; JSON-LD syntax; emulated status codes.

NOT TESTED: any real request from any real crawler or with any crawler user-agent string against www.m4os.com or a Render deployment; whether Render serves `404.html` with status 404 and applies the rewrite and header rules exactly as emulated; Cloudflare bot settings, WAF and challenge behaviour for the four allowed crawlers; whether OAI-SearchBot and Claude-SearchBot honour the `$` end-anchor in `Allow: /$`; Google Rich Results Test and the Schema.org validator (the JSON-LD was only syntax-checked); Google Search Console and Bing Webmaster Tools; Core Web Vitals and mobile performance of the new pages; the AI visibility benchmark (still no question run on any platform). No crawler compatibility is claimed.

## 5. Remaining risks and dependencies

1. Render behaviour must be confirmed on a preview before any production deploy. The riskiest assumptions: static files take precedence over rewrite rules, `404.html` returns status 404, `/product` resolves, and a missed app route would 404. The CI test reduces the last risk but cannot prove the first three. A Render preview deploy is infrastructure activity, so I have not started one.
2. Deep links in emails and bookmarks (invitations, RFI and report share links, notifications) must still resolve. The emulation covers `/rfi/external/*`, `/projects/*` and the auth routes; confirm on a preview with real links.
3. Cloudflare may block or challenge the allowed crawlers regardless of robots.txt. Needs a log or test review.
4. The duplicate host `engineeringos-web.onrender.com` is still publicly reachable and will serve the same pages; its canonical points to `https://www.m4os.com/`, which mitigates but does not remove duplication. The existing apex-to-www redirect is preserved and not changed by this release.
5. Prerendered markup differs only by the time the app boots; a visitor may briefly see the static snapshot before the app replaces it.
6. `Allow: /$` and `Allow: /product$` rely on `$` support. It is part of the robots standard and works in Google and Bing; other parsers are unconfirmed.
7. The new pages depend on the feature matrix. Product copy is limited to claims that were already public; Stage 3 content must wait for approval.
8. Company identity is placeholders only. `/about` stays noindex and unlinked until you supply and approve the legal name, address, phone and email. No Contact page was created.
9. The repo's own readiness documents rate the app "NOT READY" for private beta and public launch and note there is no privacy policy or terms. A public SEO push also needs those pages.
10. Name ambiguity with Epic Games' RealityCapture remains; mitigated by always writing "Reality Capture by M4OS" and the explicit "not photogrammetry" statement. Trademark review is still recommended.
11. Search Console and Bing Webmaster setup, plus the baseline benchmark, still need your account access.

## 6. Decisions needed from you

1. Approve or amend `FEATURE_VERIFICATION_MATRIX.md` (especially rows A5, A6, A7, A10, A12, A13, A15, A16, and the B-section items you want public).
2. Supply the official company details for `/about`, or tell me to leave it as a draft.
3. Decide whether to block additional training-only crawlers by name (CCBot, Applebot-Extended, Meta-ExternalAgent, Bytespider) and whether Claude-User, ChatGPT-User and PerplexityBot should stay in the generic group.
4. Authorise a Render preview deploy of this branch (non-production) so the routing assumptions in section 5 can be tested for real, or tell me you will do it.
5. Authorise real crawler tests, once a preview or the live site is reachable, from a machine without the current network restrictions.

## 7. How to review

1. Check out the branch, run `pnpm --filter web build`, then `node apps/web/scripts/verify-seo-build.mjs`.
2. Open `docs/seo/evidence/after/` for the generated robots.txt, sitemap and rendered HTML, and `evidence/before/` for the previous state.
3. Production deployment will not be requested until you have reviewed this and approved it explicitly.

---

## Update 2 (after owner decisions of 2 December 2026)

1. Crawler policy v2 (`apps/web/src/marketing/seo.ts`, tests and verifier updated). Three separate policies in robots.txt: search indexing (Googlebot, Bingbot, OAI-SearchBot, Claude-SearchBot), user-directed retrieval (ChatGPT-User, Claude-User), and training/bulk dataset crawlers blocked (GPTBot, ClaudeBot, Google-Extended, CCBot, Bytespider, Meta-ExternalAgent, Applebot-Extended, AI2Bot, Amazonbot). All allowed groups get public marketing pages only. The file states that robots.txt is not access control; private routes rely on authentication, the noindex shell and the noindex headers. Items beyond the owner's named list (Bytespider, Meta-ExternalAgent, Applebot-Extended, AI2Bot, Amazonbot) are my additions as "identified bulk dataset/training crawlers"; remove any the owner disagrees with.
2. Copy: RFI line softened from "drawing updates tracked" to "Raised against a drawing, then answered" so no revision-control workflow is implied.
3. New documents in `docs/seo/`: `FEATURE_VERIFICATION_MATRIX.md` (v2, owner classifications, production test protocol W1 to W10), `DUPLICATE_HOST_RISK_ASSESSMENT.md`, `LEGAL_READINESS_CHECKLIST.md`.
4. Verification: 75 of 75 build checks pass (emulated routing), 16 of 16 marketing unit tests pass.
5. Render preview: NOT yet done. See the outstanding blocker in the final report.

## 6. Final remediation (owner authorization of 2026-12-03)

1. Canonical host is `https://www.m4os.com` throughout (canonicals, sitemap, robots.txt `Sitemap:` line, JSON-LD, 404 text). No apex migration.
2. Token-link pages (`/rfi/external/:token`, `/progress-report/:token`, `/documents/external/:token`) no longer call `/auth/refresh`. Token validation, expiry and authorization are server-side and unchanged; backend not modified.
3. Production routing is explicit: every application route and every link the API emits (`/workforce` was added) is rewritten to the noindex app shell; there is no catch-all, so unknown URLs return a genuine HTTP 404.
4. `/404.html` and `/app-shell.html` carry `X-Robots-Tag: noindex, nofollow` and a noindex meta tag when served directly.
5. Web-vitals telemetry is not started for an anonymous visitor on a public marketing page. Application, auth and token routes keep it. Application monitoring is not disabled globally.
6. Self-hosted fonts, lazy-loaded IBM Plex Mono and the HSTS policy (`max-age=31536000; includeSubDomains`, no preload) are unchanged.

## 7. Release candidate additions (merge with production main 9a55688)

1. Merged current production main; `index.html` resolved in favour of the generated per-page head (www canonical and JSON-LD now generated); static `public/sitemap.xml` removed in favour of the generated one.
2. robots.txt allows the public render resources (`/assets/`, favicons, manifest, OG image, logo, hero images) for search and retrieval crawlers, as production's current robots.txt does; training crawlers stay blocked.
3. Google Calendar OAuth return fixed: API redirects to `/projects/workforce`, web keeps `/workforce` as a query-preserving redirect, the Workforce page opens on the schedule tab when `?calendar=` is present.
4. Full review, Blueprint plan, deployment sequence and rollback: `PRODUCTION_RELEASE_REVIEW.md`.
