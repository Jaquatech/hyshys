import Fastify, { type FastifyError, type FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { ApiError } from "./http.js";
import { registerDebug } from "./routes/debug.js";
import { registerEvents } from "./routes/events.js";
import { registerRules } from "./routes/rules.js";
import { registerTestRelay } from "./routes/test.js";

export interface AppDeps {
  db: DatabaseSync;
  debugUrl: string;
  fetch?: typeof fetch;
}

export interface AppOptions {
  logger?: boolean;
}

// Builds the admin API without listening on a port; server.ts does the listening.
export function buildApp(deps: AppDeps, options: AppOptions = {}): FastifyInstance {
  const app = Fastify({ logger: options.logger ?? false });

  // Every error answers as {"error": "..."}. Unexpected server errors are logged without request details.
  app.setErrorHandler((err: FastifyError, req, reply) => {
    const status = err.statusCode ?? 500;
    if (err instanceof ApiError) return reply.code(status).send({ error: err.message });
    if (status >= 500) {
      req.log.error(err);
      return reply.code(500).send({ error: "internal error" });
    }
    const badJson = err.code === "FST_ERR_CTP_INVALID_JSON_BODY" || err.code === "FST_ERR_CTP_EMPTY_JSON_BODY";
    return reply.code(status).send({ error: badJson ? "body is not valid JSON" : err.message });
  });

  app.get("/api/health", async () => ({ status: "ok", name: "hyshys-ui" }));

  registerRules(app, deps.db);
  registerDebug(app, deps.db);
  registerEvents(app, deps.db);
  registerTestRelay(app, { debugUrl: deps.debugUrl, fetch: deps.fetch });

  return app;
}
