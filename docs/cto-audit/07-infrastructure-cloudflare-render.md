# Infrastructure: Cloudflare and Render

*M4OS CTO audit, cycle 1. Dated 2027-01-01. Labels: VERIFIED (observed or tested), CONFIGURED (read from code or settings), UNVERIFIED.*

1. All services were deployed and healthy when observed. Health reports database, queue, object storage and notification outbox as ok.
2. `/api/v1/health` returns 200 even when the database is down (already recorded in the project's known issues).
3. File storage is in Eastern Europe and the servers are in Oregon, which adds latency to server-side file work.
4. Render prices are UNVERIFIED: the price pages could not be reached from the audit environment.
5. Configuration hardening items for Cloudflare, Render and GitHub are in the private register. This repository is public. Details of open security weaknesses are kept in a private issue register held by the owner, not here.
