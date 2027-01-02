# EngineeringOS™ Reality Capture

A construction-project platform connecting site reality capture, spatial
context, and engineering action into one auditable workflow:

```
Capture → assign to project/location → view drawing/BIM/history context
→ create issue or snag → assign and track progress → verify with new
evidence → produce an auditable record
```

**Current status:** actively implemented, not a v1.0 foundation-phase
project. See [`engineering-review/CURRENT_STATUS.md`](engineering-review/CURRENT_STATUS.md)
for a source-verified status snapshot (dated 2026-09-28; it does not cover
modules added since), including what had and hadn't been browser/load-tested.
This README gives the architecture and local-dev setup. For anything newer
than that snapshot, the code and CI are the reference.

## Current architecture

Monorepo (pnpm workspaces):

| Path | What it is | Status |
|---|---|---|
| `apps/web` | React 18 + Vite + Tailwind SPA, the main product UI | Implemented but not browser-verified beyond the features explicitly noted in CURRENT_STATUS.md |
| `apps/api` | NestJS REST API (`/api/v1`), the system of record | Implemented |
| `apps/ifc-service` | NestJS worker consuming a Bull/Redis queue, parses IFC models into `.frag` geometry via `@thatopen/components`/`web-ifc` | Implemented |
| `apps/ai-service` | Python/FastAPI internal service: Qdrant-backed semantic search and ingestion, risk and report narratives, drawing title-block extraction, GIS preparation. The user-facing AI assistant is not here; it lives in `apps/api` (`modules/ai`, with shared provider, usage and service-client code in `modules/ai-platform`), which calls this service over HTTP | Implemented; LLM-backed endpoints need a provider key set in the Render dashboard (`sync: false` in `render.yaml`) |
| `apps/mobile` | Expo/React Native field-capture companion (camera, offline SQLite queue, background sync) | Implemented, phone/tablet capture-focused; not full web feature parity |
| `apps/browser-extension` | Small browser extension | Implemented |
| `apps/workforce-agent` | Windows workforce agent (.NET 8): active app, idle time and optional screenshots, sent with a per-PC device token. Replaced the earlier Node agent (`apps/agent`, removed 21 Dec 2026). API: `docs/workforce-agent-api.md` | Implemented; installer built by CI |
| `apps/cad-agent` | Windows CAD agent (.NET): runs approved AutoCAD QC on GIS-prepared drawings at a company workstation and returns DWG, QC report and logs. See `docs/cad-agent/README.md` | Implemented |
| `packages/types` | Shared TypeScript types (`@engineeringos/types`) used by `api`/`web`/`mobile`/`ifc-service` | Implemented |
| `apps/adm-gis-prep` | Python tool (CLI + local web UI) that prepares CAD drawings for ADM SDD / DRM BDMS GIS submission and produces a provisional, non-official QC report. Also runs inside `engineeringos-ai-service` behind the **GIS Preparation** project module (`apps/api/src/modules/gis-prep`) | Implemented (DXF-first MVP) |
| `tools/bim-debug` | Forensic tooling for BIM geometry-pipeline regressions | Implemented; its regression test needs a real IFC fixture not committed to the repo (self-skips otherwise) |

API modules (60, one per folder in `apps/api/src/modules`; each has real
controllers/services, not stubs). Near-namesakes are noted as siblings.
Full verification history is in `engineering-review/CURRENT_STATUS.md`.

| Module (`apps/api/src/modules/`) | What it owns | Route prefix (under `/api/v1`) |
|---|---|---|
| `ai` | AI assistant gateway: project-scoped tools, domain guard, usage limits | `projects/:projectId/assistant` |
| `ai-connections` | A user's own AI provider credential (Settings > AI) | `ai-connections` |
| `ai-platform` | Shared AI infrastructure (LLM providers, usage log, `apps/ai-service` client); no routes, see its README | — |
| `api-keys` | Company Public API keys and their project scopes | `api-keys` |
| `audit` | Project audit log for the all-projects management roles | `audit` |
| `auth` | Sign-in, tokens, password reset, sessions | `auth` |
| `bim` | IFC model upload, processing jobs and BIM viewer data | `projects/:projectId/bim` |
| `buildings` | Building / level / location hierarchy of a project | `projects/:projectId` (`buildings/...`) |
| `cad-agents` | Automated AutoCAD agent: workstations, enrollment, CAD QC jobs | `cad-agents`, `cad-agent/v1`, `projects/:projectId/gis-prep/jobs/:gisJobId/cad-jobs` |
| `captures` | Reality captures (photo, video, 360°) and mobile sync | `projects/:projectId/captures` |
| `chat` | Real-time chat rooms, company and project | `chat`, `projects/:projectId/chat` |
| `contact` | Public "Contact us" form, emailed, nothing stored | `contact` |
| `convert` | Toolbox file tools on the AI service: Magical converter and Peditor (`pdf-forge`) | `tools/convert`, `tools/pdf` |
| `documents` | Project documents and public document share links | `projects/:projectId/documents`, `public/documents/:token` |
| `drawings` | Viewer floor plans that captures, issues and pins sit on (sibling of site-drawings) | `projects/:projectId/drawings` |
| `email` | System SMTP mail (password reset, invitations); no routes | — |
| `email-sending` | Send-only mail from a user's Gmail / Outlook, and project email history | `email-integration/gmail`, `email-integration/outlook`, `projects/:projectId/emails` |
| `engineering-library` | Engineering Library documents (team read, Platform Owner write) | `library` |
| `future-updates` | Platform Owner's future updates list | `platform/future-updates` |
| `gis-prep` | ADM / DRM GIS drawing preparation jobs | `projects/:projectId/gis-prep` |
| `health` | Liveness and readiness probes | `health` |
| `issues` | Issues: raise, assign, close, forward, bulk actions | `projects/:projectId/issues` |
| `mail-centre` | Mail Centre: reading a user's connected mailboxes | `mail` |
| `mail-intake` | OpenInbox intake: files mail to project addresses into RFIs, documents and snags (flag off by default) | `mail-intake` |
| `meetings` | Video meetings (LiveKit), guest join links and LiveKit webhook | `meetings`, `public/meetings`, `webhooks/livekit` |
| `messaging` | Direct messages | `messages` |
| `notifications` | In-app and push notifications, preferences, devices | `notifications` |
| `platform-companies` | Platform Owner: tenant companies (create, suspend, reinvite) | `platform/companies` |
| `private-vault` | Platform Owner's private file vault | `vault` |
| `progress-reports` | Project progress reports and public report links | `projects/:projectId/progress-reports`, `public/progress-reports/:token` |
| `project-contractors` | Documents Hub contractor registry per project | `projects/:projectId/contractors` |
| `projects` | Projects, members, invitations, organisations, permission grants | `projects` (`projects/:id/...`) |
| `public-api` | Public REST API and MCP endpoint, X-API-Key auth | `public-api`, `mcp` |
| `qa-inspections` | Simple pass/fail QA inspections (`qa_inspections`; sibling of qaqc) | `projects/:projectId/qa-inspections` |
| `qaqc` | Formal QA/QC records: WIR, MIR, NCR, SOR and sign-off | `projects/:projectId/qaqc` |
| `qr-links` | QR / share links to files, signed-in and anyone-with-the-link | `qr-links`, `public/qr` |
| `reality` | BIM + reality alignment: plan and panorama registration, issue links in the model | `projects/:projectId/reality` |
| `reports` | Project KPIs, briefings, PDF reports and company summary | `projects/:projectId/reports`, `reports` |
| `requests` | Company requests (leave, IT, custom types) and their approval chains | `requests` |
| `rfis` | RFIs, external reviewer access and public RFI links | `projects/:projectId/rfis`, `public/rfis/external/:token` |
| `nexus` | M4OS NEXUS: P6 and MS Project import, critical path, BIM element mapping, BOQ and quantity surveying, cost and 4D. See [docs/nexus.md](docs/nexus.md) | `projects/:projectId/nexus` |
| `amnex` | AMNEX by M4OS: hazards, risk assessments and JSA, inspections, incidents, corrective actions and HSE indicators. See [docs/amnex.md](docs/amnex.md) | `amnex`, `projects/:projectId/amnex` |
| `risk` | Project risk register and AI risk narratives | `projects/:projectId/risk` |
| `share` | Live peer sharing relay and stored shares | `share` |
| `site-drawings` | Revisioned drawing register: revisions, workflow status, EDAR engineering review, packages, SharePoint, bulk import (sibling of drawings) | `projects/:projectId/site-drawings`, `projects/:projectId/engineering-review`, `site-drawings/sharepoint-integration`, ... |
| `snagging` | Snag items | `projects/:projectId/snag-items` |
| `storage` | Object storage service, signed URLs, upload checks; no routes | — |
| `submittals` | Submittals | `projects/:projectId/submittals` |
| `subscription` | Plans, checkout and Stripe webhook | `subscription` |
| `telemetry` | Web vitals reports (tokens stripped) | `telemetry` |
| `tenancy` | Company registration, settings and signup code | `company` |
| `timeline` | BuildLens location timelines and phase overview | `projects/:projectId/timeline` |
| `transmittals` | Transmittals | `projects/:projectId/transmittals` |
| `users` | Company users, roles, admin password reset | `users` |
| `webhooks` | Outgoing Public API webhooks: endpoints, secrets, deliveries | `webhooks` |
| `website` | Public status page and demo request form, plus their Platform Owner screens | `status`, `demo-requests`, `platform/website` |
| `whatsapp` | WhatsApp messaging integration and its webhook | `webhooks/whatsapp` |
| `workforce` | Workforce intelligence: agent, devices, activity, screenshots, scheduling, calendars | `workforce/...`, `workforce-agent/v1`, `me/calendar-connections` |
| `workspace` | The caller's own workspace (tasks, reminders, saved items) and project command centre | `me`, `projects/:projectId/command-center` |

Deployment target is Render (`render.yaml`): a managed Postgres 16
instance, a Redis instance, the API as a Docker web service (with a
pre-deploy migration step), the IFC worker as a Docker background worker,
the AI service and its Qdrant vector DB as private services, and the web
app as a static site. See `CURRENT_STATUS.md` §5 for exactly when and how
migrations run in that deployment.

## Local development setup

### Prerequisites
- Node.js >= 22.13.0
- pnpm 11.15.1 (`corepack enable` or `npm install -g pnpm@11.15.1`)
- Docker Desktop (for local Postgres/Redis/MinIO/Qdrant)

### 1. Install
```bash
pnpm install
```
`postinstall` automatically builds `@engineeringos/types`, which every
other package depends on.

### 2. Environment
```bash
cp apps/api/.env.example apps/api/.env.local
# Defaults match infrastructure/docker/docker-compose.yml
```

### 3. Start infrastructure
```bash
docker compose -f infrastructure/docker/docker-compose.yml up -d
# Postgres (mapped to host port 5433, not 5432 — see the compose file's own
# comment), Redis, MinIO (S3-compatible), and Qdrant all start.
```

### 4. Run migrations
```bash
pnpm db:migrate
```
Applies every file in `apps/api/src/database/migrations/` in order,
tracked in a `_migrations` table. It is safe to re-run: already-applied
migrations are skipped.

### 5. Start the API
```bash
pnpm dev:api
# http://localhost:3000, Swagger UI at http://localhost:3000/api/docs
# (Swagger is disabled when NODE_ENV=production)
```

### 6. Start the web app
```bash
pnpm dev:web
# http://localhost:5173, proxies /api to the API above (see apps/web/vite.config.ts)
```

### 7. Register a company and sign in
```bash
curl -X POST http://localhost:3000/api/v1/company/register \
  -H "Content-Type: application/json" \
  -d '{"companyName":"Demo Engineering","slug":"demo-engineering","adminEmail":"admin@demo.com","adminFirstName":"Admin","adminLastName":"User","adminPassword":"SecurePass123!"}'

curl -X POST http://localhost:3000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@demo.com","password":"SecurePass123!"}'
# Returns accessToken — use as a Bearer token, or just sign in via the web UI.
```

## Services (local development)

| Service | URL | Credentials |
|---------|-----|-------------|
| API | http://localhost:3000 | JWT |
| Swagger | http://localhost:3000/api/docs | — |
| Web app | http://localhost:5173 | — |
| MinIO Console | http://localhost:9001 | minioadmin / minioadmin |
| Qdrant Dashboard | http://localhost:6333/dashboard | — |
| Postgres | localhost:5433 | postgres / postgres |
| Redis | localhost:6379 | — |

## Verification status

How changes are tested and released: [Quality Gate](docs/engineering/QUALITY_GATE.md). How to run and debug
the tests: [Testing Runbook](docs/engineering/TESTING_RUNBOOK.md).

Continuous integration (`.github/workflows/ci.yml`) runs, on every PR and
push to `main`, against real repository scripts (no `|| true`, no
suppressed failures): install, build `@engineeringos/types`, typecheck,
test, build, and lint. See `engineering-review/CURRENT_STATUS.md` §6 and
§8 for which packages each of those covers today (several
packages don't declare every script, and that document lists which) and
the most recent verified pass/fail results.

**Implemented but not browser-verified:** the web app's rendering,
interaction, and responsive behavior beyond the specific features called
out as Playwright-verified in `CURRENT_STATUS.md`. Every frontend
correctness check in CI today is `tsc`/`vite build` succeeding. That proves the
code compiles, not that it renders or behaves correctly.

**Implemented but not load-tested:** IFC processing at scale, Bull queue
behavior under concurrent jobs, and API behavior under realistic
concurrent request volume. No load-testing tooling exists in this
repository today.

## Known limitations

See `engineering-review/CURRENT_STATUS.md` (verified snapshot, 2026-09-28) and
`engineering-review/NEXT_STEPS.md` (prioritized follow-ups; superseded session files are in `engineering-review/archive/`) for the full,
current list. Headline items:
- Presigned upload URLs don't enforce their declared size limits at the
  storage layer. The gap affects every upload path and is not fixed yet.
- Postgres row-level security is not a real security boundary in any
  environment this app currently runs in (production included, as
  configured in `render.yaml`). Tenant isolation rests on application-level
  `WHERE company_id = ...` filtering today. See `CURRENT_STATUS.md` §4.
- Web (Vitest) and mobile tests exist but cover mainly shared logic and a
  few workflow screens; most page-level workflows have no automated test.
- AI features depend on `AI_PROVIDER` and its provider key, which are set
  by hand in the Render dashboard (`sync: false` in `render.yaml`); with
  none configured, AI requests fail closed.

## Deployment

Render, via `render.yaml`: push to the connected branch, or trigger a
manual deploy from the Render dashboard. Migrations run automatically as
a pre-deploy step, before the new release takes traffic (see
`CURRENT_STATUS.md` §5 for the exact mechanism). This document does not
cover changing production credentials, environment values, or
infrastructure. Those require direct access to the Render dashboard and
are intentionally outside the scope of anything automated in this repo.
