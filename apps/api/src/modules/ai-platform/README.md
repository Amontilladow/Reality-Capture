# AI platform

Shared AI infrastructure that feature modules build on. Nothing here is a
user-facing feature, so any module may import from it without creating a
dependency cycle with the assistant.

| Folder | What it does | Used by |
|---|---|---|
| `providers/` | One adapter per LLM vendor (Anthropic, Gemini, OpenAI-compatible) behind `AiProvider`, chosen by `AI_PROVIDER`. No code outside this folder imports a vendor SDK. | assistant, AI connections, risk, reports |
| `usage/` | Records every model call in `ai_usage_log` and enforces the daily and per-minute limits for each role. | assistant, risk, reports |
| `briefings/` | Writes the report briefing, risk briefing and risk explanation: Cloudflare first (same daily Neurons), then the ai-service. `ASSISTANT_AI_PROVIDER=platform` skips Cloudflare. | risk, reports |
| `ai-service-client/` | HTTP client for the internal Python service (`apps/ai-service`): search, ingestion, risk and report narratives, title-block extraction. | assistant, captures, issues, site drawings, briefings |

Feature modules that use these:

- `modules/mujax`: AI answers for Mujax, the in-app guide. Cloudflare Workers AI first (free daily Neurons, counted in `usage/`), then the platform provider, else the browser's built-in answer. `GET /mujax/status` (super admin) shows today's use.
- `modules/ai`: the AI assistant (chat, tools, domain guard, system prompt). Cloudflare first (`providers/cloudflare-first.provider.ts`, same daily Neurons as Mujax), then the platform provider. `ASSISTANT_AI_PROVIDER=platform` skips Cloudflare.
- `modules/ai-connections`: each company's own provider keys and model choice.
