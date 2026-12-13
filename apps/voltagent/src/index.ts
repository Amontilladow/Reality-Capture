import { Agent, Memory, VoltAgent } from "@voltagent/core";
import { LibSQLMemoryAdapter } from "@voltagent/libsql";
import { createPinoLogger } from "@voltagent/logger";
import { honoServer } from "@voltagent/server-hono";

const logger = createPinoLogger({ name: "voltagent", level: "info" });

// Conversation memory, stored locally in SQLite (git-ignored).
const memory = new Memory({
  storage: new LibSQLMemoryAdapter({
    url: "file:./.voltagent/memory.db",
    logger: logger.child({ component: "libsql" }),
  }),
});

// Reads ANTHROPIC_API_KEY from the environment.
const model = `anthropic/${process.env.ANTHROPIC_MODEL ?? "claude-sonnet-5-5"}`;

const assistant = new Agent({
  name: "assistant",
  instructions: "A helpful assistant for the Reality Capture engineering team.",
  model,
  memory,
});

new VoltAgent({
  agents: { assistant },
  server: honoServer({ port: Number(process.env.PORT ?? 3141) }),
  logger,
});
