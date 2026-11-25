import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { badRequest, objectBody } from "../http.js";

// Platform settings (db/schema.sql, table settings). The "Require API key" switch is stored as the value "1" or "0"
// of the key require_api_key; the proxy reads it on every refresh. A missing row means off.
const REQUIRE_KEY = "require_api_key";

export function registerSettings(app: FastifyInstance, db: DatabaseSync): void {
  const readRequireKey = db.prepare("SELECT value FROM settings WHERE key = ?");
  const writeRequireKey = db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
  );
  const countActiveKeys = db.prepare("SELECT COUNT(*) AS n FROM client_keys WHERE revoked_at IS NULL");

  app.get("/api/settings/require-key", async () => {
    const row = readRequireKey.get(REQUIRE_KEY) as { value: string } | undefined;
    return { enabled: row?.value === "1" };
  });

  // Body: exactly {"enabled": boolean}. Turning the switch on also reports how many database keys are active, so
  // the UI can warn when there are none (environment keys may still exist, so enabling with 0 is allowed).
  app.put("/api/settings/require-key", async (req) => {
    const body = objectBody(req.body);
    const extra = Object.keys(body).filter((k) => k !== "enabled");
    if (extra.length > 0) throw badRequest("body must be {enabled: boolean}");
    if (typeof body.enabled !== "boolean") throw badRequest("enabled must be true or false");

    writeRequireKey.run(REQUIRE_KEY, body.enabled ? "1" : "0");
    if (!body.enabled) return { enabled: false };
    const { n } = countActiveKeys.get() as { n: number };
    return { enabled: true, active_keys: Number(n) };
  });
}
