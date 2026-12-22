import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyError, type FastifyInstance, type FastifyServerOptions } from "fastify";
import { existsSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { registerAuthGuard } from "./auth/guard.js";
import { registerHostGuard } from "./host-guard.js";
import { ApiError } from "./http.js";
import { registerAuth } from "./routes/auth.js";
import { registerDebug } from "./routes/debug.js";
import { registerClientKeys } from "./routes/client-keys.js";
import { registerConfigTransfer } from "./routes/config-transfer.js";
import { registerDocs } from "./routes/docs.js";
import { registerEvents } from "./routes/events.js";
import { registerLicenses } from "./routes/licenses.js";
import { registerModelRouting } from "./routes/model-routing.js";
import { registerPacksAndProfiles } from "./routes/packs-profiles.js";
import { registerRules } from "./routes/rules.js";
import { registerRelayRoutes } from "./routes/relay-routes.js";
import { registerReports } from "./routes/reports.js";
import { registerRuleSets } from "./routes/rule-sets.js";
import { registerRuleStatus } from "./routes/rule-status.js";
import { registerSettings } from "./routes/settings.js";
import { registerStats } from "./routes/stats.js";
import { registerTestRelay } from "./routes/test.js";
import { registerTestlab } from "./routes/testlab.js";
import { registerUsers } from "./routes/users.js";
import { registerVersion } from "./routes/version.js";

export interface AppDeps {
  db: DatabaseSync;
  debugUrl: string;
  fetch?: typeof fetch;
}

export interface AppOptions {
  // true/false, or Fastify logger options (the tests pass a stream to capture the log output).
  logger?: boolean | FastifyServerOptions["logger"];
  // Folder with the built frontend (ui/web/dist). Relative to this file it resolves the same from src and dist.
  webDir?: string;
  // Repository root (README.md, docs/, CHANGELOG.md). Same relative resolution as webDir.
  docsRoot?: string;
  // Environment for HYSHYS_COMMIT and HYSHYS_BUILT (the version page). Defaults to process.env.
  env?: Record<string, string | undefined>;
  // Extra Host names to accept besides localhost, 127.0.0.1 and ::1 (HYSHYS_ALLOWED_HOSTS).
  allowedHosts?: string[];
}

const DEFAULT_WEB_DIR = fileURLToPath(new URL("../web/dist", import.meta.url));
const DEFAULT_DOCS_ROOT = fileURLToPath(new URL("../../", import.meta.url));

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

  // Host and origin checks run first, before sign-in: they stop DNS rebinding and cross-site writes.
  registerHostGuard(app, options.allowedHosts);
  // The sign-in guard is registered before any route, so it covers all of them (no-op while no users exist).
  registerAuthGuard(app, deps.db);
  app.get("/api/health", async () => ({ status: "ok", name: "hyshys-ui" }));

  registerAuth(app, deps.db);
  registerUsers(app, deps.db);
  registerRules(app, deps.db);
  registerRuleSets(app, deps.db);
  registerClientKeys(app, deps.db);
  registerConfigTransfer(app, deps.db);
  registerModelRouting(app, deps.db);
  registerPacksAndProfiles(app, deps.db, { debugUrl: deps.debugUrl, fetch: deps.fetch });
  registerRelayRoutes(app, deps.db);
  registerDebug(app, deps.db);
  registerEvents(app, deps.db);
  registerStats(app, deps.db);
  registerReports(app, deps.db, { env: options.env ?? process.env });
  registerSettings(app, deps.db);
  registerTestRelay(app, { debugUrl: deps.debugUrl, fetch: deps.fetch });
  registerTestlab(app, deps.db, { debugUrl: deps.debugUrl, fetch: deps.fetch });
  registerRuleStatus(app, { debugUrl: deps.debugUrl, fetch: deps.fetch });
  const root = options.docsRoot ?? DEFAULT_DOCS_ROOT;
  registerDocs(app, { root });
  registerLicenses(app, { root });
  registerVersion(app, {
    debugUrl: deps.debugUrl,
    fetch: deps.fetch,
    root,
    env: options.env ?? process.env,
  });

  const webDir = options.webDir ?? DEFAULT_WEB_DIR;
  if (existsSync(join(webDir, "index.html"))) serveWeb(app, webDir);

  return app;
}

// Serves the built frontend. Unknown browser paths (/tester, /rules, ...) get index.html so the
// client-side router can take over; unknown /api/ paths keep the JSON 404.
function serveWeb(app: FastifyInstance, root: string): void {
  app.register(fastifyStatic, { root, wildcard: false });
  app.setNotFoundHandler((req, reply) => {
    const path = req.url.split("?")[0];
    const wantsHtml = req.headers.accept?.includes("text/html") ?? false;
    if (req.method === "GET" && !path.startsWith("/api/") && wantsHtml) {
      return reply.type("text/html").sendFile("index.html");
    }
    return reply.code(404).send({ error: "not found" });
  });
}
