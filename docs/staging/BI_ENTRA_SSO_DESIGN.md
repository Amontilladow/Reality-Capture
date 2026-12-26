# M4OS BI: Microsoft Entra sign-in design (Phase 4, S1, local only)

Date: 26 December 2026. Scope: preparation and local tests. No Entra application was created, no Entra tenant was contacted, nothing was deployed. Code: `infrastructure/staging/superset/` (`entra_tokens.py`, `entra_security.py`, `superset_config.py`, `roles.py`, `Dockerfile`).

## 1. Design

1. Mode switch: `BI_AUTH_MODE` = `db` (default, current behaviour) or `entra`. Any other value stops start-up.
2. In `entra` mode start-up requires `BI_ENTRA_TENANT_ID`, `BI_ENTRA_CLIENT_ID` and `BI_ENTRA_CLIENT_SECRET`. Tenant and client must be GUIDs; `common`, `organizations` and domain names are refused (single tenant only).
3. The ID token is validated by our own code (`entra_tokens.py`), not by the library default: RS256 only, key id required, signature checked against the tenant-specific key set, audience equal to the client id, issuer equal to the tenant v2.0 issuer, `tid` equal to the tenant, `ver` equal to 2.0, expiry, issued-at and not-before required (60 s leeway), `oid` must be a GUID. Key set cached one hour, stale use at most 24 h, forced refresh on an unknown key id at most every 5 minutes, network timeout (3 s connect, 5 s read). Key endpoint down means sign-in refused.
4. Authorisation is by Entra App Role only. App Role value `BI.Viewer` maps to Superset role `BI_Viewer`. Nothing else can be granted (guard rejects Admin, Alpha, empty). Users with no mapped role are refused **before** a user row is created. Default registration role is `BI_NoAccess`, an empty role with no permissions (created by `roles.py`). If `BI_NoAccess` is missing everyone is refused.
5. Roles resync at every login. When the role is removed in Entra, the next sign-in is refused and the stored roles are reduced to `BI_NoAccess` at once; an open session loses access on its next request.
6. Username is the Entra `oid`; email from `email`, `upn` or `preferred_username`. Local password sign-in is closed in this mode; the Entra access token is not kept in the session cookie.
7. Rate limit: GET limit `BI_LOGIN_RATE` (default 30 per minute) on the auth routes, because the library limits only POST. `RATELIMIT_ENABLED` is forced on in this mode.
8. Session lifetime in this mode: `BI_SESSION_SECONDS`, default 7200 (2 hours). This bounds how long a removed user keeps access without a new sign-in. **Decision for Moe.**
9. Pinned library added to the image: `Authlib==1.6.9` (the Superset 6.1.0 image runs Python 3.10, which rules out Authlib 1.10; 1.6.9 needs only `cryptography`, which the image already has). Superset 6.1.0 itself requires `PyJWT>=2.4,<3`, `cryptography>=42.0.4,<47`, `flask-appbuilder>=5.0.2,<6`.

## 2. Findings in the library defaults (Flask-AppBuilder 5.0.2 and 5.3.1)

1. The Azure provider does not verify the ID-token signature unless `verify_signature` is set, and even then uses the common key set with no issuer, audience or tenant check.
2. Its profile request has no timeout; a missing email raises an unhandled error.
3. `AUTH_RATE_LIMITED` covers POST only, while OAuth routes are GET.
4. Superset enables rate limiting only when `SUPERSET_ENV=production` (image default not verified).
5. With registration on, the registration role is always added; role resync needs `AUTH_ROLES_SYNC_AT_LOGIN`.
6. Only one authentication type can be active, so password and Entra cannot coexist; the library already refuses the `db` provider in OAuth mode.
7. Behind Render's proxy the rate-limit key may be the proxy address unless `ENABLE_PROXY_FIX` is set (unverified, existing concern, unchanged).

## 3. Break-glass

1. Recovery from a console shell on the service: `superset fab reset-password`, `superset fab create-admin`, `superset fab list-users` (verified present and working in 6.1.0).
2. Switch back to database sign-in: set `BI_AUTH_MODE=db` and restart; local admin passwords work again (verified). Entra-created users have no password and stay locked out.
3. There is no custom login route and none is needed (decision 1).

## 4. Prerequisites for the Entra application (to be done by an Entra administrator, not by us)

1. Single-tenant app registration; record tenant id and client id; client secret stored only in the Render environment group.
2. Redirect URI: `https://<superset host>/oauth-authorized/azure`.
3. App Role with value `BI.Viewer`, allowed member type users.
4. Assign individual users to the role (no groups, no licensing assumed; decision 2). Tokens must contain `email` or `preferred_username`.
5. Test accounts for one authorised and one unauthorised user.

## 5. Local test results

1. Unit tests `entra_unit_tests.py`: 34 of 34 passed, on PyJWT 2.15.1 and on PyJWT 2.4.0 with cryptography 44.0.3.
2. Integration tests `entra_integration_tests.py`: 54 of 54 passed, driving the real Superset 6.1.0 routes against a simulated token and key server. Covered: authorised sign-in creates one user with BI_Viewer and BI_NoAccess; dashboards open but SQL Lab, databases, users and chart execution administration are refused; unmapped, empty, unrelated, Admin and BI.Admin role claims refused with no user created; several roles grant only BI_Viewer; role removal refused and roles reduced; role restored works; deactivated user refused; wrong tenant, audience, expired, v1 token, foreign key, unknown key id, replayed nonce, forged state, missing token, provider error, key endpoint down all refused; rate limit 429 at request 31; Authlib request timeout 10 s; start-up refusals; db mode starts without Entra settings.
3. Break-glass tests `breakglass_tests.py`: 10 of 10 passed.

## 6. What remains uncertain

1. The library versions inside the deployed image could not be verified (no container runtime locally). Only version constraints were checked. Authlib 1.6.9 adds no minimum `cryptography` version beyond what the image already has. Entra integration tests were re-run locally with Authlib 1.6.9 (54 of 54).
2. Real Microsoft token shape and claims are simulated, not observed.
3. Whether the shared proxy address affects the rate-limit bucket.
