# Third-party AI data flows (Phase 6): documentation only

This describes what the code does today. It makes **no** compliance, certification, residency or
retention claim about any provider; confirm each point against the provider's current contract.
Nothing was disabled. Data classification beyond this is in `docs/DATA_INVENTORY_AND_PRIVACY_GAPS.md`.

## Flows found in the code
| Flow | Where | Data that can leave the platform | Destination |
|---|---|---|---|
| Assistant chat | `apps/api/src/modules/ai/*` | The user's question plus tool results the assistant fetches (issues, RFIs, NCRs, project records), wrapped as `<context>` blocks in the prompt | Cloudflare Workers AI when `CLOUDFLARE_*` is set (off with `ASSISTANT_AI_PROVIDER=platform`), otherwise or on failure the provider chosen by `AI_PROVIDER` (Anthropic, OpenAI-compatible gateway via `CUSTOM_OPENAI_*`, Gemini) |
| Mujax guide | `apps/api/src/modules/mujax/*` | What the user typed, their last three questions and answers in Mujax, and M4OS help text. A live task count Mujax just showed can be among those answers. No project records are looked up | Cloudflare Workers AI when `CLOUDFLARE_*` is set, otherwise or on failure the `AI_PROVIDER` provider |
| Bring-your-own provider | `ai-connections` | Same as above, using the customer's own key/base URL. Keys are AES-256-GCM encrypted at rest (`ENCRYPTION_KEY`) | Customer-chosen endpoint, including `ollama`/custom URLs. If it has no credit or rejects its key, the assistant sends that question to Cloudflare Workers AI instead and tells the person (off with `ASSISTANT_AI_PROVIDER=platform`) |
| Document / drawing extraction | `ai-client` -> `ai-service` `/drawings/extract-structured` | Drawing text/OCR content, and a time-limited signed read URL for the file | `ai-service`, then its configured LLM |
| Search | `ai-client` -> `ai-service` `/search` | Project text content used as retrieval context, company/project ids | `ai-service`, Qdrant |
| Report briefing, risk briefing and risk explanation | `apps/api/src/modules/ai-platform/briefings/*` | Report counts, risk scores, and the titles and evidence of the risks concerned. Company and project ids go only to `ai-service` | Cloudflare Workers AI when `CLOUDFLARE_*` is set (off with `ASSISTANT_AI_PROVIDER=platform`), otherwise or on failure `ai-service` `/risk/*`, `/report/briefing`, then its configured LLM |
| Ingestion / embeddings | `ai-service` `/ingest` | Document text chunks (embedding model may be local or remote per `ai-service` config) | Qdrant; embedding provider |
| Internal calls | API <-> ai-service | Authenticated with one shared `INTERNAL_SERVICE_SECRET` | Render private network |

## Facts that matter
1. Provider requests carry customer project content. A customer's data therefore reaches whichever
   provider the operator configured, and for BYO connections, the endpoint the customer typed.
2. `CUSTOM_OPENAI_*` is a gateway: the real model vendor is whatever that gateway forwards to.
3. Per-company usage is metered (`AiUsageService`); the metering records counts/cost, not a
   guarantee about prompt retention at the provider.
4. Retrieval is scoped by `company_id` / `project_id`. Verified in Phase 1B: the assistant lives under
   `projects/:projectId/assistant`, so the project-access guard authorises the project first, and every
   assistant tool is bound to that project. One lookup (risk by current resource) was not and is now fixed.
5. No prompt/response redaction layer exists for personal data (names, emails, phone numbers in issue text).

## Recommended safeguards (owner decisions; none enabled)
1. Written provider terms: no-training and retention terms, region, sub-processors; record them.
2. Company-level switch to disable AI, and a per-company allow-list of providers.
3. Block `base_url` values pointing at private/link-local addresses for BYO connections (SSRF).
4. Redact emails/phone numbers before provider calls where the answer does not need them.
5. Mint a separate secret per internal service instead of one `INTERNAL_SERVICE_SECRET`.
6. Customer-facing notice listing providers used. Needs legal review before any compliance statement.

## Optional OCR fallback: Unlimited OCR (UNLIMITED_OCR_BASE_URL)

Drawing text extraction tries Tesseract, then Indra (in-container, nothing leaves the service), and only if both read nothing and `UNLIMITED_OCR_BASE_URL` is set, sends the drawing region or page image to that endpoint (Baidu Unlimited OCR 2, which needs a GPU, so it is hosted outside this service). Disabled by default: with the variable unset no image is sent. Owner decisions before enabling: host it yourself (images stay under your control) or use a third-party provider (images go to that provider); set `UNLIMITED_OCR_API_KEY`; add the provider to the data-processor list. The tier never raises: failures simply fall back to "no text".
