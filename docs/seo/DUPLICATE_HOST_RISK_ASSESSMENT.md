# Duplicate Host Risk Assessment: engineeringos-web.onrender.com

Date: 2 December 2026. Read-only investigation. No production infrastructure was changed.

## 1. What was established

1. The Render static site `engineeringos-web` (read through the Render API, read-only) publishes `apps/web/dist`, auto-deploys from `main`, and has `renderSubdomainPolicy: enabled`, so `engineeringos-web.onrender.com` serves the same site as the custom domain. Render's documentation says a service with a custom domain also keeps its onrender.com subdomain.
2. The API service `engineeringos-api` also has `renderSubdomainPolicy: enabled`, so `engineeringos-api.onrender.com` is reachable alongside `api.m4os.com`.
3. `render.yaml` lists `https://engineeringos-web.onrender.com` in the API's `ALLOWED_ORIGINS`, so the application intentionally works from that host (login, API calls).
4. A static site contains only the public build output. A scan of `dist/` for common secret patterns found one match, inside the third-party pdf.js worker (a random string that begins like an AWS key identifier). It is almost certainly embedded data rather than a credential, but I could not prove that; treat as a low-risk item to confirm by inspection.
5. The static site holds no authenticated data. The same private routes exist on both hosts and require login; the exposure is the application login surface and the public marketing pages being reachable on a second hostname.

## 2. What could NOT be established

Fetching the onrender host and the www host through the web-fetch tool returned inconsistent summaries (one reported a canonical of `https://www.m4os.com/`, another reported `https://m4os.com/`). Those results are not reliable evidence. (Update: the canonical is `https://www.m4os.com/`; the repository's `index.html` and the generated pages now use it.) I could not make direct HTTP requests (network proxy blocks the host) and Claude in Chrome was not connected, so the live headers, redirects and canonical on all three hostnames (apex, www, onrender) remain UNVERIFIED.

## 3. Risks

1. Duplicate content: the same pages on two hosts. Mitigated, not removed, by the self-referencing canonical to the www host in this branch.
2. Indexing of the onrender host: the generated robots.txt applies on that host too, so search crawlers may crawl its public pages. Render's own feedback board shows a request to disable, redirect or add noindex headers for onrender.com URLs, marked in progress; I found no confirmation that it ships.
3. Canonical host: RESOLVED by owner decision. The canonical host is `https://www.m4os.com`; existing redirects are preserved and there is no apex migration in this release. The canonical tag, sitemap, robots.txt Sitemap line, structured data and API CORS must all agree on www (verified by the build verifier).
4. Cloudflare cannot protect the onrender host: it is not proxied through the custom domain's Cloudflare zone, so rules written there do not apply to it.
5. The same applies to the API: its onrender hostname is a second public entry point to the API surface.

## 4. Options

1. Disable the Render subdomain on the static site once the custom domain(s) are verified. Render states that after disabling, all requests to the onrender.com subdomain receive a 404 and never reach the service, and it can be re-enabled at any time. Check first that nothing depends on the host: `ALLOWED_ORIGINS`, any saved links, any Render preview or health workflow, mobile or extension builds. This is the cleanest fix.
2. Interim, client-side: a small inline script in `index.html` that redirects any visit on a `*.onrender.com` host to the canonical host. It helps people but not crawlers that do not run JavaScript, so it supplements, not replaces, option 1.
3. Keep the host but add `X-Robots-Tag: noindex`. Render headers cannot be conditioned on hostname in `render.yaml`, and applying noindex to all hosts would deindex the real site, so this is not safe today.
4. Do nothing and rely on canonical tags. Lowest effort, residual duplicate-host risk.

## 5. Recommendation

1. Canonical host is decided: `www.m4os.com`. The existing apex-to-www redirect stays as is; no DNS or Cloudflare change is made in this release.
2. Then disable the Render subdomain on `engineeringos-web` (option 1), after removing its dependency from `ALLOWED_ORIGINS` in a separate reviewed change. Do the same assessment for `engineeringos-api`.
3. Until then, keep the canonical tag in place (already in this branch) and add the interim script only if the owner wants it.
4. These are production infrastructure changes, so none has been made. Each needs the owner's explicit approval.
