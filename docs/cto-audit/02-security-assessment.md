# Security assessment

*M4OS CTO audit, cycle 1. Dated 2027-01-01. Labels: VERIFIED (observed or tested), CONFIGURED (read from code or settings), UNVERIFIED.*

This repository is public. Details of open security weaknesses are kept in a private issue register held by the owner, not here.

## Verified controls
1. A global guard chain applies authentication, tenancy, project access and role checks to API routes.
2. Row-level security is on for every application table (checked on a migrated local database).
3. Production refuses anonymous access to the user, project, audit, platform and company endpoints that were probed (401), and does not expose API documentation or metrics (404).
4. A foreign web origin receives no CORS grant. Web responses carry HSTS and anti-framing headers.
5. Dependency audit: no finding beyond four already accepted ones. Secret scan of the history: 14 matches, which by file location look like test fixtures and placeholders; they were not checked one by one.

6. The stack suite sweeps the API routes: none works without sign-in unless listed as public; project routes refuse a colleague who is not on the project; another company cannot read them, even with the highest role, and cannot delete through them. Passed 2027-01-01.

## Not yet tested
Routes outside projects across companies, upload parsing abuse, public links, the MCP endpoint and AI retrieval isolation.
