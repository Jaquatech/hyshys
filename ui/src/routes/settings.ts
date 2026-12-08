import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { badRequest, objectBody } from "../http.js";

// Platform settings (db/schema.sql, table settings). The "Require API key" switch is stored as the value "1" or "0"
// of the key require_api_key; the proxy reads it on every refresh. A missing row means off.
export const REQUIRE_KEY = "require_api_key";
export const ALLOWLIST = "allowlist";
const MAX_ALLOW_ENTRY = 200;
const MAX_ALLOW_ENTRIES = 5000;

// Entries are trimmed; empty ones are dropped and duplicates (ignoring case) are kept once.
export function normalizeAllowlist(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.some((e) => typeof e !== "string")) {
    throw badRequest("entries must be a list of strings");
  }
  const seen = new Set<string>();
  const entries: string[] = [];
  for (const e of raw as string[]) {
    const t = e.trim();
    if (t === "" || seen.has(t.toLowerCase())) continue;
    if (t.length > MAX_ALLOW_ENTRY) throw badRequest(`each entry must be at most ${MAX_ALLOW_ENTRY} characters`);
    seen.add(t.toLowerCase());
    entries.push(t);
  }
  if (entries.length > MAX_ALLOW_ENTRIES) throw badRequest(`at most ${MAX_ALLOW_ENTRIES} entries`);
  return entries;
}

export function registerSettings(app: FastifyInstance, db: DatabaseSync): void {
  const readRequireKey = db.prepare("SELECT value FROM settings WHERE key = ?");
  const writeRequireKey = db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
  );
  const countActiveKeys = db.prepare("SELECT COUNT(*) AS n FROM client_keys WHERE revoked_at IS NULL");

  // Allow list: a JSON array of strings in the settings row `allowlist`. A match whose text equals an entry
  // (case-insensitive, whole match) is not replaced. Viewers may read; the auth guard keeps PUT for admins.
  const readAllow = db.prepare("SELECT value FROM settings WHERE key = ?");
  const entriesOf = (): string[] => {
    const row = readAllow.get(ALLOWLIST) as { value: string } | undefined;
    if (!row) return [];
    try {
      const v: unknown = JSON.parse(row.value);
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  };

  app.get("/api/settings/allowlist", async () => ({ entries: entriesOf() }));

  // Body: exactly {"entries": string[]}. Entries are trimmed; empty ones are dropped and duplicates (ignoring case)
  // are kept once.
  app.put("/api/settings/allowlist", async (req) => {
    const body = objectBody(req.body);
    if (Object.keys(body).some((k) => k !== "entries")) throw badRequest("body must be {entries: string[]}");
    const entries = normalizeAllowlist(body.entries);
    writeRequireKey.run(ALLOWLIST, JSON.stringify(entries));
    return { entries };
  });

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
