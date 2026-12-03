# M4OS Authenticated Production Verification Checklist (3 December 2026)

Purpose: prove, on production, the authorisation behaviour that is verified locally. Read-only except where a test creates and then removes its own test record. Use only dedicated TEST accounts. Never use real users, never paste tokens or keys into reports (record only status code and error code).
Effective settings at release: SESSION_FRESHNESS_DB_CHECK=all, PROJECT_ACCESS_MODE=log, API_KEY_PROJECT_SCOPE_MODE=log.
IMPORTANT: PROJECT_ACCESS_MODE=log means project-access denials are LOGGED, not enforced, for routes covered by that mode. Tests P-2 and P-3 therefore expect the request to be allowed and a would-deny log line; they become 403 tests only after enforce is approved.

## 1. Accounts needed (all test data)
1.1 Company A: A-SUPER (super_admin), A-ADMIN (company_admin), A-ENGMGR (engineering_manager), A-PM (project_manager, member of Project A1 only), A-SITE (any non-all-projects role, member of A1 only), A-VICTIM (disposable user for deactivation and role-change tests, member of A1).
1.2 Company B: B-ADMIN (company_admin) and B-USER (member of Project B1).
1.3 Projects: A1 and A2 in Company A (A-PM and A-SITE are not on A2), B1 in Company B.
1.4 One legacy API key created BEFORE the release (if any exists) and one new key created after it, each on a test project. Keys are created by A-ADMIN in Developer Settings.
1.5 Access to Render logs for engineeringos-api (owner) to confirm the log lines named below.

## 2. Tests
Format: ID | action | expected | evidence.

### 2.1 Login and session
L-1 | A-ADMIN logs in (POST /api/v1/auth/login), then GET /auth/me | 200, correct role and company | status codes
L-2 | Wrong password | 401, no token | status
L-3 | Refresh (POST /auth/refresh) then use new access token | 200 | status
L-4 | Submit the Register Company page (company registration) with a made-up invite token, using a throwaway email | 403 REGISTRATION_CLOSED (migration 106 held) | status and code, NOT 500
L-5 | Logout then reuse old refresh token | refused | status

### 2.2 Session revocation, role change, deactivation
S-1 | A-VICTIM logs in, keeps access token T1. A-ADMIN deactivates A-VICTIM (DELETE /users/:id or the UI). Immediately call GET /auth/me with T1 | 401 or 403 within one request; never 200 | status, time delta
S-2 | Reactivate A-VICTIM, log in again | 200 | status
S-3 | A-VICTIM holds token T2. A-ADMIN changes A-VICTIM role (PATCH /users/:id). Use T2 on a route needing the old role | 401 TOKEN_STALE (client refreshes once) | status and code
S-4 | After S-3 the refreshed token carries the NEW role | role matches | /auth/me
S-5 | Log in as A-VICTIM, then A-ADMIN deactivates; confirm Render logs for engineeringos-api show NO SECURITY_ALERT[redis-session-invalidation-failed] and NO SESSION_CHECK_UNAVAILABLE | none present (if Redis is healthy) | log search with timestamps
S-6 | Deactivated user cannot refresh | refused | status

### 2.3 Project access
P-1 | A-PM reads Project A1 data | 200 | status
P-2 | A-PM requests a Project A2 resource | ALLOWED while mode=log; Render log shows a would-deny line for A-PM and A2 | status, log line
P-3 | A-SITE same as P-2 | same | same
P-4 | A-ENGMGR reads A1 and A2 | 200 both | status
P-5 | Malformed project id (not a UUID) on a project route | 400, never 500 | status

### 2.4 API-key scoping
K-1 | Create a new key in Developer Settings with project A1 only (A-ADMIN) | key shown once; scope listed | UI, no key recorded
K-2 | GET /api/v1/public-api/projects with the new key (header x-api-key) | only A1 returned | list of project ids
K-3 | New key on /public-api/projects/{A2}/issues | refused (403) | status
K-4 | Legacy key (if exists) on A1 and A2 routes | allowed while mode=log, logged as legacy use | status, log line
K-5 | Revoke the new key (DELETE /api-keys/:id), reuse it | 401 | status
K-6 | Company admin cannot create a key for a project outside Company A | refused | status

### 2.5 Audit authorisation
U-1 | GET /api/v1/audit as A-ADMIN | 200 | status
U-2 | Same as A-ENGMGR (all-projects role) | 200 | status
U-3 | Same as A-PM and A-SITE (not in the all-projects list) | 403 | status
U-4 | Same as B-ADMIN | 200 but contains ONLY Company B entries, none of Company A | counts and ids

### 2.6 Cross-company isolation
X-1 | B-ADMIN requests Project A1 by id | 404 or 403, no data | status
X-2 | B-USER lists projects, users, issues | only Company B data | ids
X-3 | B-ADMIN tries PATCH /users/:id on an A-company user | 404 or 403, no change | status
X-4 | A key created in Company A used against a Company B project id | refused | status
X-5 | Direct message thread between two Company A users is invisible to A-SUPER (participants only) | 403 or empty | status

### 2.7 Critical workflows (smoke)
W-1 Create an issue on A1 and view it. W-2 Upload a small test file or capture. W-3 Open the web app at https://m4os.com, load a project, no console errors. W-4 Chat or notification socket connects (no immediate rejection).

## 3. Pass criteria and stop rule
All expected results met; no 5xx in the window; no SECURITY_ALERT line. Any failure in S-1, S-3, U-3, U-4, X-1 to X-4: stop, record the evidence, and treat as a rollback trigger (docs/security/M4OS_RELEASE_EXECUTION_LOG_2026-12-03.md section 7); do not improvise changes.

## 4. Remaining items not testable this way
4.1 Database role isolation and RLS on production (scripts 01 and 02) need an allowed host; the allowlist is unchanged.
4.2 Redis outage behaviour in production is not exercised on purpose; it is covered by the restart and unit tests.
4.3 Migrations 106 and 108 stay held (ceiling 107).
