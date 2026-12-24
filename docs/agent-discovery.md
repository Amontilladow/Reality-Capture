# Agent discovery for m4os.com

How www.m4os.com tells AI agents what M4OS offers, for the nine checks of
isitagentready.com. Everything listed describes something that really exists:
the read-only Public API (API key required), its MCP endpoint (same key, same
data) and the public marketing pages. Nothing exposes tenant data.

## In the code (deploys with the website and the API)

| Check | Where | What |
| --- | --- | --- |
| Link headers (RFC 8288) | `render.yaml`, path `/` | `Link:` to api-catalog, ai-catalog, service-doc, service-desc |
| Content Signals | `apps/web/src/marketing/seo.ts`, `render.yaml` | `Content-Signal: ai-train=no, search=yes, ai-input=yes` in robots.txt and as a header |
| API catalog (RFC 9727) | `/.well-known/api-catalog` | linkset for the Public API and the MCP endpoint |
| OpenAPI | `/openapi/public-api.json` | the four read-only Public API routes |
| Agent skills index | `/.well-known/agent-skills/index.json` | one skill, `m4os-public-api`, with its SHA-256 |
| ARD / AI catalog | `/.well-known/ai-catalog.json` | MCP server card, OpenAPI and skill entries |
| MCP Server Card | `https://api.m4os.com/api/v1/mcp/server-card` | SEP-2127 card; endpoint `POST /api/v1/mcp` |
| WebMCP | `apps/web/src/lib/webmcp.ts` | 3 tools on public pages: list pages, open a page, developer info |

The documents are built by `apps/web/src/marketing/agent-discovery.ts` and
written by `scripts/prerender.mjs`. `agent-discovery.test.ts` keeps the
OpenAPI file in step with `public-api.controller.ts` and the Link header in
step with `render.yaml`.

## In Cloudflare (owner's approval needed, not done by code)

### Markdown for Agents (`Accept: text/markdown`)

The website is a static Render site, which cannot choose a response by the
`Accept` header. Cloudflare can, for a zone it proxies:

1. `www.m4os.com` must be proxied by Cloudflare (orange cloud).
2. Dashboard: m4os.com > Agent Readiness > Markdown for Agents > turn on
   "Serve Markdown to AI agents". Or API:
   `PATCH /zones/{zone_id}/settings/content_converter` with `{"value":"on"}`.
3. The origin already sends `Content-Signal: ai-train=no, search=yes, ai-input=yes`,
   which Cloudflare keeps on the markdown copy instead of its own default (`ai-train=yes`).

### DNS-AID records

Only an MCP server exists (no A2A agent), so only MCP records:

```dns
mcp.m4os.com.             3600 IN SVCB 1 api.m4os.com. alpn=h2 proto=mcp path=/api/v1/mcp
_mcp._agents.m4os.com.    3600 IN SVCB 0 mcp.m4os.com.
_index._agents.m4os.com.  3600 IN SVCB 1 www.m4os.com. alpn=h2 well-known=ai-catalog.json
```

`mcp.m4os.com` is a new name because `api.m4os.com` points to Render and a
name with a CNAME cannot also hold an SVCB record. `proto`, `path` and
`well-known` are draft keys without IANA numbers yet; if Cloudflare's SVCB
form refuses them, this check cannot be passed in Cloudflare yet.

DNSSEC is recommended: DNS > Settings > Enable DNSSEC in Cloudflare, then add
the DS record it shows at the domain registrar.
