# Platform Owner identity, personal workspace and About the Developer page

Status: built for review, 27 Dec 2026. Not merged, not deployed. Nothing in production changes until each release
step below is taken in its own reviewed change.

Source: the owner's spec "M4OS – Platform Owner Identity, Personal Workspace & Public Founder Profile" (27 Dec 2026).

## 1. What was found before building

| Area | Finding | Consequence |
|---|---|---|
| Platform Owner identity | Already exists: `PlatformOwnerService` (apps/api/src/common/platform-owner). A caller is the owner only when `PLATFORM_OWNER_EMAILS` **and** `PLATFORM_OWNER_COMPANY_IDS` (Render dashboard) match, and the `users` row for that exact id is active, verified and still carries that email. Re-checked against the database on every owner-only request. Fails closed. | Reused, not duplicated. It is not a database role or a user-editable field, so it cannot be self-assigned, set at registration, or gained by a company admin or super admin. |
| Owner-only areas | `PlatformOwnerGuard` + `@PlatformOwnerOnly('hidden')` answers 404 to everyone else. Already used for Private Vault, Companies, Future updates, Website. | The new editor uses the same guard. |
| All-projects access | Comes from the company role (`ALL_PROJECTS_ACCESS_ROLES`, e.g. `super_admin`), inside the owner's own company. | Unchanged. No cross-company access was added (see section 7, decision 2). |
| Audit | `AuditInterceptor` writes every authenticated write to `audit_log`. | Owner-profile routes get explicit labels; every action through `PlatformOwnerGuard`'s owner path is now marked `metadata.platformOwner = true`. |
| Future updates | Owner-only list (registry + page), with a test that fails if a held migration has no entry. | Two entries added; the editor is a tab on the page. |
| Hosts | The app is served by `engineeringos-web` on `www.m4os.com` (`m4os.com` forwards to it); API on `api.m4os.com`. **`app.m4os.com` does not exist.** The refresh cookie belongs to `api.m4os.com` with `SameSite=None`. | A new subdomain needs only a custom domain, a DNS record and an allowed origin. Sessions work across hosts with no change. |
| `/about` | Reserved in `marketing/page-registry.ts` for an unpublished **About M4OS** company draft (legal name, address). Routing is explicit in `render.yaml` and a test keeps it in step with `App.tsx`. | The public page is built but not routed yet, so `render.yaml` (deployment configuration) is untouched. Choosing the address is decision 1. |

## 2. What was built

### Platform Owner identity
- Unchanged mechanism (configuration + database verification). The editor shows the verified identity card:
  display name, position (Founder & Platform Owner, as suggested in the spec), platform M4OS, access level
  Platform Owner (Super Admin when the owner's company role is `super_admin`), all-projects yes/no, and how it is assigned.
- Audit: every request served through the owner path is marked `platformOwner: true` in `audit_log`; profile
  actions also go to the append-only `owner_profile_audit`.

### Owner profile editor (Future updates > About the Developer)
- Tab on `/projects/future-updates?tab=about`, plus an "About the Developer" item in the owner-only menu group.
- Edit display name, position, headline, introduction, the six profile topics from the spec, employment history
  (add, edit, reorder, remove; responsibilities and achievements per role), achievements, expertise, product vision
  and motivation, product link, email, LinkedIn, optional contact link, CV file name.
- Upload or replace the photo (JPEG, PNG, WebP, 5 MB) and CV (PDF, 10 MB).
- Save draft, Preview (placeholders shown as dashed boxes), Publish, Unpublish, activity list.
- While migration 141 is held the editor and preview still work; saving is disabled and the API answers 409.

### Public page
- `AboutDeveloperView` (shared with the preview) and `pages/public/AboutDeveloperPage.tsx`, inside the marketing layout.
- Public mode never shows a placeholder: empty fields and sections are left out.
- Not routed in `App.tsx` yet (release step 4).

### moe.m4os.com
- `lib/owner-entry.ts`: when the browser's host equals `VITE_OWNER_ENTRY_HOST`, `/` sends a signed-out visitor to the
  normal sign-in and, after it, the owner to the owner area and anyone else to their usual projects page.
- Same app build, same API, same accounts, same sign-in. No separate account, environment or admin area. Off until
  the build setting is set.

## 3. API

All under `/api/v1`.

| Method | Path | Who | What |
|---|---|---|---|
| GET | `/platform/owner-profile` | Owner (others 404) | Draft, publish state, identity |
| PUT | `/platform/owner-profile` | Owner | Save draft `{ content }` (normalised server-side) |
| GET | `/platform/owner-profile/preview` | Owner | Draft rendered as the public shape |
| POST | `/platform/owner-profile/upload-url` | Owner | Signed upload link `{ kind: photo|cv }` |
| POST | `/platform/owner-profile/files` | Owner | Confirm upload; type checked on stored bytes |
| GET | `/platform/owner-profile/files/:kind/url` | Owner | Short-lived link to the draft file |
| DELETE | `/platform/owner-profile/files/:kind` | Owner | Remove draft file |
| POST | `/platform/owner-profile/publish` | Owner | Copy draft + files into the published snapshot |
| POST | `/platform/owner-profile/unpublish` | Owner | Take the page down |
| GET | `/platform/owner-profile/audit` | Owner | Last 100 profile actions |
| GET | `/public/owner-profile` | Anyone | Published snapshot only; 404 unless `OWNER_PROFILE_PUBLIC=true` and published |
| GET | `/public/owner-profile/cv` and `/photo` | Anyone | 302 to a 2-minute (CV) or 5-minute (photo) signed link to the **published** file |

Content rules (`normaliseOwnerProfile`, shared package): every field trimmed and capped; links must be `https`
with no user name or password; LinkedIn only on `linkedin.com`; email must look like an email; unknown keys dropped;
CV file name stripped to safe characters and forced to `.pdf`. Applied on save, on publish and on every public read.
`toPublicOwnerProfile` is a fixed whitelist (no storage keys, no internal ids, no draft).

## 4. Database: migration 141 (released 30 Dec 2026)

File: `apps/api/src/database/migrations/141_owner_profile.sql`. Released on the owner's word: the ceiling is 141. The
public route stays off until `OWNER_PROFILE_PUBLIC` is set.

- `owner_profile`: one row (`id = 1`, enforced). `draft` JSONB, `published` JSONB (NULL = unpublished), draft and
  published photo/CV keys, `published_at`, `updated_by`, `updated_at`. Size checks on both JSONB columns.
- `owner_profile_audit`: append-only log.
- RLS forced on both. `platform_owner` policy (all actions) only when `app.platform_owner = 'true'`, which the API
  sets only inside `PlatformOwnerGuard` routes. `public_read` (SELECT only, `owner_profile` only) when
  `app.system_bypass = 'true'`; the public read selects the published columns only.
- Grants: `app_user` gets SELECT/INSERT/UPDATE on the profile and SELECT/INSERT on the audit (no DELETE). Where the
  legacy `app_bypass_rls` role exists, its DELETE/TRUNCATE rights on these tables are revoked (found while testing
  against a real database: `app_user` inherits them as a member).
- Additive only: no existing table, row or user is touched. Rollback: `DROP TABLE owner_profile_audit, owner_profile;`

Release (a reviewed change): move the file into `migrations/`, raise `APPROVED_MIGRATION_CEILING` to 141, add an
entry to `docs/release/migration-release-log.md`. The pre-deploy command then applies it.

## 5. Security notes

- Editor: 404 for anonymous visitors, ordinary users, company admins and super admins who are not the configured
  owner, by URL or by API (guard + RLS, both tested).
- Public: only the published snapshot through the whitelist; 404 while the switch is off, while unpublished, and while
  the table does not exist. Rate limited (60/min profile, 30/min files).
- Files: uploads go to an owner-scoped incoming key; the confirm step refuses any other key, checks size, reads the
  stored bytes and accepts only real PDF (`%PDF-`) or JPEG/PNG/WebP magic bytes, then stores the file again with that
  verified type. SVG and HTML are refused. The bucket stays private; public links are short-lived signed links.
- A replaced file stays public until the next Publish; files no longer shown are deleted on publish.

## 6. Proposed Render and Cloudflare configuration (not applied)

### moe.m4os.com
1. Render > `engineeringos-web` > Settings > Custom Domains > add `moe.m4os.com`. Render shows the target
   (`engineeringos-web.onrender.com`).
2. Cloudflare > m4os.com > DNS > add `CNAME moe -> engineeringos-web.onrender.com`, **DNS only (grey cloud)** until
   Render shows the certificate as issued. Proxying can be turned on afterwards with SSL mode Full (strict).
3. Render > `engineeringos-api` > Environment > `ALLOWED_ORIGINS`: append `,https://moe.m4os.com`.
4. Render > `engineeringos-web` > Environment > `VITE_OWNER_ENTRY_HOST=moe.m4os.com`, then redeploy the site (read at build time).

No cookie change is needed: the refresh cookie lives on `api.m4os.com` with `SameSite=None; Secure`.

### Public page
- Recommended: `https://www.m4os.com/about` (no new domain). Needs the `/about` rewrite to `/app-shell.html` added to
  `engineeringos-web` routes in `render.yaml` together with the `App.tsx` route, and the About M4OS company draft moved
  to another path (e.g. `/company`).
- If `app.m4os.com/about` is preferred: add `app.m4os.com` as a custom domain on `engineeringos-web`, a CNAME in
  Cloudflare as above, `https://app.m4os.com` in `ALLOWED_ORIGINS`, and the same rewrite.
- Then set `OWNER_PROFILE_PUBLIC=true` on `engineeringos-api`.

## 7. Decisions for the owner

1. Public address: `www.m4os.com/about` (recommended, replaces the unpublished company draft's slot) or `app.m4os.com/about`.
2. Cross-company access: the Platform Owner reaches all projects in **his own company** through the super admin role,
   and the platform-wide areas (Companies, Future updates, Website, Vault) through the owner identity. Reading other
   companies' projects was **not** added, because it would widen tenant isolation. Say if that is wanted.
3. Brand: the page uses the approved M4OS app tokens (navy, gold accent, Inter in the app). The spec mentions teal;
   the current design system maps "teal" to the same warm accent.

## 8. Tests

- API unit: `apps/api/src/modules/owner-profile/owner-profile.spec.ts` (access metadata, guard 404 for admins,
  audit labels, public 404 cases, whitelist, signed CV link, file type and size checks, migration held and additive).
- API real database (opt-in, migration applied by hand on a disposable database):
  `owner-profile.db.spec.ts` (save, publish, unpublish, switch off, RLS for tenant/plain/system sessions, no delete
  for the app role, one row only).
- Web: `AboutDeveloperView.test.tsx`, `AboutDeveloperPage.test.tsx`, `OwnerProfileEditor.test.tsx`, `owner-entry.test.ts`.
