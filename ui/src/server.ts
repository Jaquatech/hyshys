import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { buildApp } from "./app.js";
import { loadEnvFiles } from "./envfile.js";
import { parseAllowedHosts } from "./host-guard.js";

const fileEnv = loadEnvFiles([new URL("../../.env", import.meta.url), ".env"]);
for (const [k, v] of Object.entries(fileEnv)) {
  if (!process.env[k]) process.env[k] = v;
}

const dbPath = process.env.HYSHYS_DB ?? "../hyshys.db";
const db = new DatabaseSync(dbPath);
// The Go proxy writes to the same file; wait for its locks instead of failing at once.
db.exec("PRAGMA busy_timeout = 5000");
db.exec(readFileSync(new URL("../../db/schema.sql", import.meta.url), "utf8"));

const app = buildApp(
  { db, debugUrl: process.env.HYSHYS_DEBUG_URL ?? "http://127.0.0.1:8790" },
  { logger: true, allowedHosts: parseAllowedHosts(process.env.HYSHYS_ALLOWED_HOSTS) },
);

// HYSHYS_UI_HOST is for containers, where the port is published by Docker; keep the default otherwise.
await app.listen({ host: process.env.HYSHYS_UI_HOST || "127.0.0.1", port: Number(process.env.HYSHYS_UI_PORT ?? 8788) });
