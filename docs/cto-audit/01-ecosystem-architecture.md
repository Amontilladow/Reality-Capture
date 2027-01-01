# Ecosystem architecture

*M4OS CTO audit, cycle 1. Dated 2027-01-01. Labels: VERIFIED (observed or tested), CONFIGURED (read from code or settings), UNVERIFIED.*

| Component | Technology | Hosting (CONFIGURED) |
|---|---|---|
| API | NestJS, `/api/v1` | Render web service, Starter (0.5 CPU, 512 MB), Oregon |
| Web | React, Vite | Render static site |
| IFC worker | Bull, web-ifc | Render background worker, Starter |
| AI service | FastAPI, Qdrant | Render private services, Starter; Qdrant on a 5 GB disk |
| Database | PostgreSQL 16 with row-level security | Render basic 256 MB, 15 GB disk, no high availability |
| Queue and cache | Redis-compatible | Render Key Value, free plan, persistence off |
| Files | S3 API | Cloudflare R2, location EEUR |
| DNS and edge | Cloudflare | m4os.com, Free plan |

Other applications in the monorepo: mobile, android-twa, browser-extension, adm-gis-prep, cad-agent, workforce-agent.
Deployment: services redeploy on every commit to `main`. The API runs database migrations before each deploy.
