# Pre-push package for the private scratch repository

Status: awaiting owner approval. Nothing has been pushed, merged, deployed or changed on Render or DNS.

## 1. What would be pushed
Target: private repo `m4os-seo-preview-scratch`, single branch `seo-preview`, one commit, no parent history.
1. Source tree = product branch `seo/phase1-public-marketing` at `7bb0ca5` (base `main` 76602ba; commits df7b968, 390978f, e687e8b, 7bb0ca5), flattened into one snapshot commit (local scratch commit `85626bd` is superseded by the final snapshot; the hash is recorded in the owner message).
2. Removed from the snapshot: `.github/` (so no Actions run in the scratch repo), `.claude/`, `.hallmark/`, `infrastructure/`.
3. Root `render.yaml` is replaced by `docs/seo/preview/render.preview.yaml`. The production Blueprint is not in the scratch repo.
4. Full file list: `preview-scratch-files.txt` (one path per line, with SHA-256 manifest `preview-scratch-manifest.sha256`).
5. Product changes vs main: 37 files (29 added, 7 modified, 1 renamed), +2242 / -102. Patches and bundle regenerated in outputs.

## 2. Secrets and production data
Scan of the snapshot (1376 files):
1. Patterns checked: AWS key IDs, PEM private keys, Anthropic/OpenAI-style keys, GitHub tokens, Slack tokens, credentialed database URLs. Two hits, both the local-development default `postgres:postgres@` URL in `apps/ai-service/.env.example` and `apps/ai-service/app/config.py` (hosts `postgres` and `localhost`). Not production credentials.
2. Env-like files present: five `*.example` files only. No `.env`, key, certificate, dump or service-account files.
3. `pnpm-lock.yaml` excluded from the credentialed-URL scan because it holds registry URLs; it contains no secrets.
4. No database, no seed data dumps, no uploads. Migrations are schema only.
5. Limits: pattern scanning cannot prove absence of every secret. Owner should review the manifest. Git history is not pushed, so historical secrets cannot travel with it.

## 3. The preview cannot reach production
1. One service only: static site `m4os-seo-preview-web`. No databases, workers, private services, key-value stores, environment groups.
2. Only env vars: `VITE_API_BASE=https://api.invalid/api/v1` (reserved, non-resolving TLD), `NODE_VERSION`, `PNPM_VERSION`. No secret or `sync: false` entries.
3. Static output contains no server code. Any API call from the preview fails at DNS.
4. Render workspace-level environment groups are not referenced; the Blueprint does not link to production services.
5. Caveat: the preview creates a new Render service in the existing workspace (free plan). Same account, separate service. Owner may prefer a separate workspace.

## 4. Exact Render preview configuration
File: `docs/seo/preview/render.preview.yaml` (becomes root `render.yaml`).
1. Name `m4os-seo-preview-web`, `runtime: static`, `plan: free`, `branch: seo-preview`, `autoDeploy: false`.
2. Build: `npm install -g pnpm@11 && pnpm install --frozen-lockfile --filter web... && pnpm --filter @engineeringos/types build && pnpm --filter web build`; publish `apps/web/dist`. Same as production.
3. Routes and headers identical to production, plus one preview-only header `X-Robots-Tag: noindex, nofollow` on `/*` to keep the test site out of search. Consequence: "no X-Robots-Tag on public pages" is verified only by the local emulator and after production deploy, not on the preview.
4. Verified: the snapshot builds standalone with a frozen lockfile and passes 80/80 emulator checks.
5. Creating the service needs the Render create-blueprint flow (plan, then owner approval) or a manual Dashboard Blueprint; it is an infrastructure action and waits for your approval.
6. Delete the preview service after testing.

## 5. Additional verification results
A. Crawler policy vs official documentation: `CRAWLER_POLICY_VERIFICATION.md`. No list changes required. ChatGPT-User and Meta-ExternalFetcher may ignore robots.txt by vendor statement.
B. pdf.js worker key-pattern match: the matched string is embedded data inside an unmodified `pdfjs-dist@4.10.38` worker, present in the official npm package, inside a long run of font/encoding data. Not a credential. Value not reproduced here. Residual: low.
C. Database-role isolation gap: documented as an open production requirement in `engineering-review/KNOWN_ISSUES.md` and the launch readiness notes. Repo state: migration 052 creates `app_user` with grants and FORCE ROW LEVEL SECURITY; `render.yaml` sets `DB_USER=app_user` for runtime and a separate migrator credential. Therefore the code and Blueprint are designed to close the gap. Whether production actually runs as `app_user` is not verifiable from the repo and I did not query production. Treat as OPEN until you confirm. Owner check (read-only, run against production):
   `SELECT current_user, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user;` using the API's runtime credential, expected `app_user | f | f`; and `SELECT relname FROM pg_class WHERE relkind='r' AND relnamespace='public'::regnamespace AND relrowsecurity AND NOT relforcerowsecurity;` expected zero rows.
   This is unrelated to SEO changes but remains a launch blocker for commercial use.
D. Hostname test plan: `HOSTNAME_TEST_PLAN.md`.
E. Sitemap: emulator now asserts exactly `/` and `/product`.
F. Prerender exposure: emulator asserts dist HTML files are exactly `index.html`, `product/index.html`, `app-shell.html`, `404.html`; no source maps; no env/key/backup files; prerendered public HTML has no private-route links, API URLs or tokens.

## 6. Change since last report
`/about` is now a true unpublished draft: not built, not routed, no rewrite, so it returns 404. Previously it was a built noindex page.

## 7. Decisions needed from you
1. Approve creating the scratch repo with this snapshot (and who creates it: the repo must exist and be attached to this session with push access).
2. Preview global noindex header: keep (recommended) or remove for full header fidelity.
3. Same workspace or separate Render workspace for the preview.
4. Optional: add Amzn-SearchBot / Amzn-User policy; adopt AI-training preference signals later.
