# Hostname test plan: www (canonical), apex, Render web, Render API

Run every command from a machine with open internet access (the build sandbox cannot reach these hosts). Nothing here changes infrastructure. Record each result in the table at the end. Replace `$` placeholders only where stated.

Canonical host: `https://www.m4os.com` (owner decision: the existing www canonical and redirects are kept; no apex migration in this release). All canonical URLs, sitemap entries, robots.txt `Sitemap:` line and JSON-LD URLs use `https://www.m4os.com`.

Hosts: `WWW=https://www.m4os.com` (canonical), `APEX=https://m4os.com` (existing redirect to www, tested read-only, never changed here), `RWEB=https://engineeringos-web.onrender.com`, `RAPI=https://engineeringos-api.onrender.com`, `API=https://api.m4os.com`.

## 0. Preconditions
1. Preview first (Section 6). Production hosts are tested read-only (GET/HEAD/OPTIONS only, no login, no POST).
2. Production hosts are tested only after the owner approves a production deploy, except the read-only baseline in 1.

## 1. Baseline (current production, before any deploy)
```
for h in $APEX $WWW $RWEB; do echo "== $h"; curl -sI -o /dev/null -w "%{http_code} %{redirect_url}\n" $h/; done
curl -sI $APEX/robots.txt | head -5; curl -s $APEX/robots.txt | head -20
curl -sI $APEX/this-does-not-exist | head -3
```
Expected today: a 200 SPA catch-all for unknown paths (soft 404); this is the defect Phase 1 fixes.

## 2. Apex to www (existing redirect, preserved; nothing is changed)
```
curl -sI $APEX/ | grep -i -E "^HTTP|^location"
curl -sI "$APEX/product?x=1" | grep -i -E "^HTTP|^location"
curl -sI http://m4os.com/ | grep -i -E "^HTTP|^location"
curl -sI http://www.m4os.com/ | grep -i -E "^HTTP|^location"
curl -sI $WWW/ | grep -i -E "^HTTP|^strict-transport"
```
Expected: the apex (and plain HTTP) redirect to `https://www.m4os.com/...` with 301 or 308, path and query preserved, and `https://www.m4os.com/` answers 200 with `Strict-Transport-Security: max-age=31536000; includeSubDomains` (no preload). This records the current behavior as the baseline; no redirect, DNS or HSTS change is part of this release.

## 3. Render web hostname (decision 6: do not disable yet)
```
curl -sI $RWEB/ | grep -i -E "^HTTP|^x-robots|^link"
curl -s  $RWEB/ | grep -i -o '<link rel="canonical"[^>]*>'
curl -s  $RWEB/robots.txt | head -3
```
Expected after deploy: the page canonical is `https://www.m4os.com/` (absolute, so the duplicate host canonicalizes to www). The onrender robots.txt is identical to the apex; this is the known weakness. Interim mitigation to evaluate in preview only: serve `X-Robots-Tag: noindex` when Host is onrender. Static sites cannot vary headers by host, so the real fix is disabling the `onrender.com` subdomain (reversible) once Section 5 passes.

## 4. Page-level checks (run against PREVIEW, then WWW after approval)
| # | URL | Status | Canonical | robots meta | X-Robots-Tag | Body marker |
|---|---|---|---|---|---|---|
| 1 | / | 200 | https://www.m4os.com/ | index, follow | none | "Reality Capture by M4OS" in H1 |
| 2 | /product | 200 | https://www.m4os.com/product | index, follow | none | product H1 |
| 3 | /product/ | 200 or 301 to /product | /product | index | none | same |
| 4 | /about | 404 | none | noindex | any | 404 body |
| 5 | /nope | 404 (real status) | none | noindex | any | 404 body, no scripts |
| 6 | /login | 200 | none | noindex | noindex | empty shell |
| 7 | /projects/123 | 200 | none | noindex | noindex | empty shell |
| 8 | /rfi/external/abc | 200 | none | noindex | noindex | empty shell |
| 9 | /accept-invitation?token=x | 200 | none | noindex | noindex | empty shell |
| 10 | /reset-password?token=x | 200 | none | noindex | noindex | empty shell |
| 11 | /sitemap.xml | 200 | n/a | n/a | n/a | exactly 2 URLs |
| 12 | /robots.txt | 200 text/plain | n/a | n/a | n/a | matches repo evidence; `Sitemap: https://www.m4os.com/sitemap.xml` |
| 13 | /nope, /workforce/x, /assets/missing.js | 404 (real status) | none | noindex | noindex | 404 body |
| 14 | /404.html, /app-shell.html (direct) | 200 | none | noindex | noindex | noindex shell, never indexable |
| 15 | /workforce, /notifications, /documents/external/abc, /progress-report/abc | 200 | none | noindex | noindex | app shell |
```
for p in / /product /product/ /about /nope /login /projects/123 /rfi/external/abc "/accept-invitation?token=x" "/reset-password?token=x" /sitemap.xml /robots.txt; do
  printf "%-32s " "$p"; curl -s -o /tmp/b -D /tmp/h -w "%{http_code} " "$BASE$p"
  grep -i -o 'x-robots-tag:.*' /tmp/h | tr -d '\r' | tr '\n' ' '
  grep -i -o '<link rel="canonical"[^>]*>' /tmp/b | head -1 | tr '\n' ' '
  grep -i -o '<meta name="robots"[^>]*>' /tmp/b | head -1; echo
done
```
Also: view source of #1 and #2 (content present without JavaScript); log in to the preview with a test account only if the preview has an API (it will not; see Section 6) so private-route behavior is limited to shell and headers.
Deep-link check: load #7 and #8 in a browser; the app must boot and route client-side. In preview this shows the shell and a failed API call, which is expected.

## 5. API and client dependencies (assess web and API separately)
Facts from the repo:
1. Web build calls `https://api.m4os.com/api/v1` (render.yaml `VITE_API_BASE`), so the web app does not depend on `engineeringos-api.onrender.com`.
2. The desktop agent and its README use `engineeringos-api.onrender.com/api/v1` as the example server URL and persist whatever the user entered in `config.json`. Existing enrolled agents may point at the onrender API host.
3. The browser extension takes the server URL from user input.
4. Mobile reads `EXPO_PUBLIC_API_BASE_URL` per build; release builds fail without it. Which host shipped builds use is not recorded in the repo.
5. OAuth callback comments in the API config name `engineeringos-api.onrender.com`. The actually registered redirect URIs in Microsoft and Google consoles are unknown to me.
6. `ALLOWED_ORIGINS` includes the onrender web origin, so disabling the web hostname does not break CORS for www (and the apex redirect).

Tests (read-only):
```
curl -s -o /dev/null -w "%{http_code}\n" $API/api/v1/health
curl -s -o /dev/null -w "%{http_code}\n" $RAPI/api/v1/health
curl -sI -X OPTIONS $API/api/v1/auth/login -H "Origin: https://www.m4os.com" -H "Access-Control-Request-Method: POST" | grep -i -E "^HTTP|access-control"
curl -sI -X OPTIONS $API/api/v1/auth/login -H "Origin: https://m4os.com" -H "Access-Control-Request-Method: POST" | grep -i access-control-allow-origin   # apex origin: informational only
```
Owner checks before any hostname is disabled: (a) Microsoft and Google OAuth consoles, which redirect URIs are registered; (b) the host stored in enrolled agents (`config.json`) and in the latest mobile build; (c) webhook or email links generated with the onrender host (grep production logs for the host).
Recommendation: web hostname can be disabled after Section 3 passes on www. API hostname stays until (a) to (c) are clear. Sequence: web first, API later, each reversible.

## 6. Preview environment (scratch repo)
See `PRE_PUSH_PACKAGE.md`. The preview has no API, so Sections 1 to 3 and the status, header, canonical, sitemap and robots rows of Section 4 are the only things it can prove. API connectivity is tested only against production hosts, read-only.

## 7. Result log
| Test | Host | Expected | Actual | Pass/Fail | Date |
|---|---|---|---|---|---|
| (fill in) | | | | | |
