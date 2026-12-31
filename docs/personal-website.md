# Personal website at moe.m4os.com

Status: built for review, 27 Dec 2026. Not merged, not deployed, no DNS record, nothing published. Merging and every
release step below wait for the owner's explicit approval.

Source: the owner's spec "M4OS — Build Personal Developer Identity at moe.m4os.com" (27 Dec 2026).

## 0. Two destinations, kept apart

| Destination | What it is | What this change does to it |
|---|---|---|
| `www.m4os.com/about` | Reserved for the official About page. Today it is **not live**: `/about` has no route in `App.tsx` or `render.yaml`, and its slot in `marketing/page-registry.ts` is an unpublished "About M4OS" company draft. PR 463's About the Developer page is built but also unrouted. | Nothing. No route, registry entry, rewrite or PR 463 component is changed. |
| `moe.m4os.com` | New personal professional website (this change). | Built as a separate static build with its own HTML, so it cannot change what `www.m4os.com` serves. |

## 1. Page structure and navigation

Six pages, one top bar (name and logo on the left, page links on the right, scrolls sideways on a phone), one footer.

| Path | Page | Content |
|---|---|---|
| `/` | Profile | Name, position, headline, tagline, CTA buttons, photo, key facts, executive summary, leadership and transformation topics, key achievements |
| `/experience` | Experience | Reverse-chronological timeline (employer, position, dates, location, responsibilities, achievements), education, memberships, training |
| `/expertise` | Expertise | Grouped competencies, software, languages |
| `/m4os` | M4OS | Vision, motivation, **Built and in use** (green "Delivered") kept apart from **Planned** (amber "Not yet available"), architecture summary, link to www.m4os.com |
| `/portfolio` | Portfolio | Selected projects, technical achievements and product initiatives. Only items marked as authorised appear publicly. |
| `/contact` | Contact | Email, LinkedIn, optional link, CV download, all configurable |

A page with nothing published is left out of the navigation. Unknown paths show "Page not found" (noindex).

## 2. Design preview

- In M4OS: Future updates > **Personal website** tab (owner only): the real component in preview mode, page switcher,
  Desktop/Mobile width, the saved draft, or a starting-draft file the owner loads in his own browser.
- Before merge: a private design preview was shared with the owner in the task thread.
- Design: M4OS dark tokens (deep navy `#0A0F1F` ground, gold accent, green for delivered, amber for planned), Inter
  throughout, flat panels, no gradients, emoji or animation. The approved brand maps "teal" to the same warm gold
  accent, so the site uses the gold rather than a new teal.

## 3. Professional information

This repository is **public**, so no career fact is stored in it. The owner's starting draft (built only from his own
CV and e-mail signature, with private details and project budgets left out) is a JSON file kept in his private
project files. He loads it on the Personal website tab: it is read in his browser only, normalised by the same rules
as the server, and saved only when he presses **Save as draft** (owner-only route, available once migration 141 is
released). Wording written from his facts (headline, summary, tagline, SEO text) is marked for his approval.

## 4. Missing information

The list of details still needed from the owner (dates, photo, CV PDF, contact details, achievements, his own words,
portfolio authorisations) was given to him privately with the starting draft. Every missing field shows as a dashed
placeholder in the preview and never on the public site.

## 5. Technical implementation

- **Content**: same draft/publish snapshot as About the Developer (migration 141, held). A new `personalSite` block in
  `OwnerProfileContent` (JSONB, so no new migration). `normalisePersonalSite` trims, caps and drops unknown keys;
  rows saved before it existed get an empty block.
- **Public data**: `GET /public/owner-profile` (existing). `toPublicOwnerProfile` now also returns `personalSite`,
  with portfolio items filtered to `authorised === true` and stripped of id and flag.
- **Owner preview**: `pages/platform/PersonalSitePreview.tsx`, a new tab on Future updates.
- **Starting draft**: `readStartingDraft` (JSON only, 200 KB cap, `normaliseOwnerProfile`), no server route.
- **Public site**: `src/personal-site/` + `personal/index.html`, built by `vite.personal.config.ts`
  (`pnpm --filter web build:personal` → `apps/web/dist-personal/`). It imports no sign-in code, service worker or
  app shell; it reads the public route with plain `fetch` and no cookies. Runtime meta: title, description,
  canonical, Open Graph and schema.org `Person` (set with `textContent`). Static title, description and site name
  come from the build settings `PERSONAL_SITE_TITLE`, `PERSONAL_SITE_DESCRIPTION` and `PERSONAL_SITE_NAME`
  (HTML-escaped; neutral defaults), so no personal wording sits in the repository. `robots.txt`, `sitemap.xml` and a
  neutral 1200×630 social image are in `personal/public/`.
- **Why a separate build**: link previews and many crawlers don't run JavaScript, and a Render static site routes by
  path, not by host. Pointing moe.m4os.com at the M4OS web site would serve the M4OS homepage tags there.
- **No second authentication system**: editing stays behind `PlatformOwnerGuard`; the public site has no sign-in.
- **No new dependency.**

### Relation to PR 463's moe.m4os.com entry point

PR 463 built an optional sign-in entry at moe.m4os.com (`VITE_OWNER_ENTRY_HOST`, unset). One host can't be both.
Recommended: moe.m4os.com serves this site, `VITE_OWNER_ENTRY_HOST` stays unset, and the owner signs in at
www.m4os.com as today. PR 463's code is unchanged.

## 6. DNS and deployment plan (not applied)

Cloudflare's record list could not be read from this session (blocked), so check first that no `moe` record exists.

1. Render: New > Static Site `engineeringos-personal`, repo `Amontilladow/Reality-Capture`, branch `main`.
   - Build command: `corepack enable && pnpm install --frozen-lockfile && pnpm --filter @engineeringos/types build && pnpm --filter web build:personal`
   - Publish directory: `apps/web/dist-personal`
   - Environment: `VITE_API_BASE=https://api.m4os.com/api/v1`, plus `PERSONAL_SITE_TITLE`,
     `PERSONAL_SITE_DESCRIPTION` and `PERSONAL_SITE_NAME` with the wording the owner approves
   - Redirects/Rewrites: redirect `/login` → `https://www.m4os.com/login` (302), then rewrite `/*` → `/index.html`
     (optional: the build also writes `experience/`, `expertise/`, `m4os/`, `portfolio/` and `contact/` copies of
     `index.html`, so direct links to those pages open even without the rewrite)
   - Headers: `/assets/*` `Cache-Control: public, max-age=31536000, immutable`; `/*` `X-Frame-Options: DENY`,
     `Referrer-Policy: strict-origin-when-cross-origin`, `X-Content-Type-Options: nosniff`
2. Render > `engineeringos-personal` > Custom Domains > add `moe.m4os.com`.
3. Cloudflare > m4os.com > DNS > add `CNAME moe → engineeringos-personal.onrender.com`, **DNS only (grey cloud)**
   until Render shows the certificate; then optionally proxy with SSL Full (strict).
4. Nothing to add to `ALLOWED_ORIGINS`: the API lets `https://moe.m4os.com` read the public owner-profile routes only, without credentials (`corsDecision` in `apps/api/src/config/allowed-origins.ts`).
5. Release migration 141 (reviewed change), fill and publish the profile, then `OWNER_PROFILE_PUBLIC=true` on the API.

Rollback: delete the CNAME (or suspend the static site). Nothing on www.m4os.com depends on it.

The service is deliberately **not** added to `render.yaml` in this change, so merging creates nothing on Render.

## 7. Security and privacy review

- Public site shows only the published snapshot through the server whitelist; 404 (neutral "not available" page,
  noindex) while unpublished or switched off.
- Portfolio confidentiality: items are hidden unless explicitly authorised; enforced on the server.
- Starting draft: not in the repository, the bundle or any API; a private file read in the owner's browser.
- No owner, app or edit link on any public page (tested on all six pages). The one way into M4OS is the footer link
  "Enter M4OS" to the ordinary sign-in page `https://www.m4os.com/login` (owner's word, 30 Dec 2026). Signing in
  happens on www.m4os.com with the same account, so owner and super admin rights stay server-verified.
- The public repository holds no career fact; the starting draft leaves out personal details and project budgets.
- External links use `rel="noopener noreferrer"`; links must be https (LinkedIn only on linkedin.com).
- JSON-LD is written with `textContent`, so published text can't inject markup.
- Public fetch sends no cookies.

## 8. Tests

- API: `owner-profile/personal-site.spec.ts` (normaliser defaults for old rows, public whitelist keeps only
  authorised portfolio items, unknown keys dropped, SEO caps, Future updates entry). `owner-profile.spec.ts` whitelist
  updated for the new field.
- Web: `PersonalSiteView.test.tsx`, `PersonalSiteApp.test.tsx`, `PersonalSitePreview.test.tsx`, design rules.
- Build: `build:personal` succeeds (≈75 KB gzip JS); main web build unchanged.

## 9. Ongoing cost

None expected. Render static sites have no monthly charge (traffic counts toward the workspace's included bandwidth, far above a profile site's needs), Cloudflare DNS on the free
plan, and the public route runs on the existing API. No domain, subscription or paid service is needed.

## 10. Approval checkpoint

Nothing merges or deploys until the owner reviews the preview and says yes. After the merge, the site still has no
public address until steps 1 to 5 of section 6 are taken, each with his approval.
