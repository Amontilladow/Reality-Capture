# voltagent

An experimental [VoltAgent](https://github.com/VoltAgent/voltagent) agent server. It is not deployed and is separate from the API's own AI module (`apps/api/src/modules/ai/`, see `docs/AI_PROVIDER_STRATEGY.md`).

## Run

```sh
cp apps/voltagent/.env.example apps/voltagent/.env   # then set ANTHROPIC_API_KEY
pnpm --filter voltagent dev
```

The server listens on port 3141. Conversation memory is kept in `apps/voltagent/.voltagent/` (git-ignored).
