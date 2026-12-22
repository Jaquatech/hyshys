import type { FastifyInstance } from "fastify";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { decryptUpstreamKey, encryptUpstreamKey, parseMasterKey } from "../crypto-key.js";
import { badRequest, conflict, inTransaction, notFound, objectBody, parseId } from "../http.js";
import { validateTargetUrl } from "./relay-routes.js";

// Upstreams and model routes for AI mode (db/schema.sql `upstreams`, `model_routes`).
// API keys are encrypted at rest with HYSHYS_MASTER_KEY (AES-256-GCM, AAD = upstream id)
// and are never returned by the API or exported in config files.
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const PATTERN_RE = /^[!-~]{1,120}$/;

export interface UpstreamFields {
  name: string;
  base_url: string;
  max_concurrent: number;
  max_queue: number;
  queue_timeout_s: number;
  enabled: boolean;
}

interface UpstreamRow {
  id: string;
  name: string;
  base_url: string;
  api_key_enc: string;
  max_concurrent: number;
  max_queue: number;
  queue_timeout_s: number;
  enabled: number;
  created_at: string;
  updated_at: string;
}

interface ModelRouteRow {
  id: number;
  pattern: string;
  upstream_id: string;
  upstream_name: string;
  upstream_enabled: number;
  rule_set_id: number | null;
  rule_set_name: string | null;
  enabled: number;
  created_at: string;
  updated_at: string;
}

export const NEW_UPSTREAM_DEFAULTS: UpstreamFields = {
  name: "",
  base_url: "",
  max_concurrent: 0,
  max_queue: 32,
  queue_timeout_s: 60,
  enabled: true,
};

export const validUpstreamId = (v: unknown): v is string => typeof v === "string" && ID_RE.test(v);

export function validateUpstreamName(v: unknown): string {
  if (typeof v !== "string" || v.length < 1 || v.length > 80) {
    throw badRequest("name must be 1 to 80 characters");
  }
  return v;
}

function validateBool(v: unknown, name: string): boolean {
  if (typeof v !== "boolean") throw badRequest(`${name} must be true or false`);
  return v;
}

function validateInt(v: unknown, name: string, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    throw badRequest(`${name} must be a whole number from ${min} to ${max}`);
  }
  return v;
}

export function validateModelPattern(v: unknown): string {
  if (typeof v !== "string" || !PATTERN_RE.test(v) || v.slice(0, -1).includes("*")) {
    throw badRequest("pattern must be 1 to 120 printable ASCII characters without spaces; * is allowed only at the end");
  }
  return v;
}

// Largest model-list reply the connection test parses (characters).
const MAX_PROBE_BODY = 2 * 1024 * 1024;

export function normalizeUpstreamBaseUrl(raw: string): string {
  return raw.replace(/\/+$/, "").replace(/\/v1$/i, "").replace(/\/+$/, "");
}

export function readUpstreamFields(body: Record<string, unknown>, base: UpstreamFields): UpstreamFields {
  const has = (k: string) => Object.hasOwn(body, k);
  return {
    name: has("name") ? validateUpstreamName(body.name) : base.name,
    base_url: has("base_url") ? normalizeUpstreamBaseUrl(validateTargetUrl(body.base_url)) : base.base_url,
    max_concurrent: has("max_concurrent")
      ? validateInt(body.max_concurrent, "max_concurrent", 0, 256)
      : base.max_concurrent,
    max_queue: has("max_queue") ? validateInt(body.max_queue, "max_queue", 0, 1000) : base.max_queue,
    queue_timeout_s: has("queue_timeout_s")
      ? validateInt(body.queue_timeout_s, "queue_timeout_s", 1, 300)
      : base.queue_timeout_s,
    enabled: has("enabled") ? validateBool(body.enabled, "enabled") : base.enabled,
  };
}

function routeRank(pattern: string): number {
  if (pattern === "*") return 2;
  if (pattern.endsWith("*")) return 1;
  return 0;
}

function comparePatterns(a: string, b: string): number {
  const ra = routeRank(a);
  const rb = routeRank(b);
  if (ra !== rb) return ra - rb;
  if (ra === 1 && a.length !== b.length) return b.length - a.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).host;
  } catch {
    return "";
  }
}

export function ensureModelRoutingTables(db: DatabaseSync): void {
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS upstreams (
      id              TEXT PRIMARY KEY,
      name            TEXT NOT NULL,
      base_url        TEXT NOT NULL,
      api_key_enc     TEXT NOT NULL DEFAULT '',
      max_concurrent  INTEGER NOT NULL DEFAULT 0,
      max_queue       INTEGER NOT NULL DEFAULT 32,
      queue_timeout_s INTEGER NOT NULL DEFAULT 60,
      enabled         INTEGER NOT NULL DEFAULT 1,
      created_at      TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS model_routes (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      pattern     TEXT NOT NULL UNIQUE,
      upstream_id TEXT NOT NULL REFERENCES upstreams(id) ON DELETE RESTRICT,
      rule_set_id INTEGER,
      enabled     INTEGER NOT NULL DEFAULT 1,
      created_at  TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
}

export function registerModelRouting(
  app: FastifyInstance,
  db: DatabaseSync,
  options: { masterKeyRaw?: string; fetch?: typeof globalThis.fetch } = {},
): void {
  ensureModelRoutingTables(db);
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const getMasterKey = () => parseMasterKey(options.masterKeyRaw ?? process.env.HYSHYS_MASTER_KEY);

  const listUpstreams = db.prepare("SELECT * FROM upstreams ORDER BY name COLLATE NOCASE, id");
  const findUpstream = db.prepare("SELECT * FROM upstreams WHERE id = ?");
  const insertUpstream = db.prepare(`INSERT INTO upstreams
    (id, name, base_url, api_key_enc, max_concurrent, max_queue, queue_timeout_s, enabled)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const updateUpstream = db.prepare(`UPDATE upstreams SET name = ?, base_url = ?, api_key_enc = ?,
    max_concurrent = ?, max_queue = ?, queue_timeout_s = ?, enabled = ?, updated_at = datetime('now')
    WHERE id = ?`);
  const deleteUpstream = db.prepare("DELETE FROM upstreams WHERE id = ?");
  const countRoutesFor = db.prepare("SELECT COUNT(*) AS n FROM model_routes WHERE upstream_id = ?");
  const reqCount24h = db.prepare(
    "SELECT COUNT(*) AS n FROM events WHERE mode = 'llm' AND upstream = ? AND ts >= datetime('now', '-24 hours')",
  );

  const listRoutes = db.prepare(`
    SELECT r.*, u.name AS upstream_name, u.enabled AS upstream_enabled, s.name AS rule_set_name
    FROM model_routes r
    JOIN upstreams u ON u.id = r.upstream_id
    LEFT JOIN rule_sets s ON s.id = r.rule_set_id`);
  const findRoute = db.prepare("SELECT * FROM model_routes WHERE id = ?");
  const findRouteByPattern = db.prepare("SELECT id FROM model_routes WHERE pattern = ?");
  const setExists = db.prepare("SELECT 1 FROM rule_sets WHERE id = ?");
  const insertRoute = db.prepare(
    "INSERT INTO model_routes (pattern, upstream_id, rule_set_id, enabled) VALUES (?, ?, ?, ?)",
  );
  const updateRoute = db.prepare(
    "UPDATE model_routes SET pattern = ?, upstream_id = ?, rule_set_id = ?, enabled = ?, updated_at = datetime('now') WHERE id = ?",
  );
  const deleteRoute = db.prepare("DELETE FROM model_routes WHERE id = ?");

  const upstreamView = (row: UpstreamRow) => ({
    id: row.id,
    name: row.name,
    base_url: row.base_url,
    has_key: row.api_key_enc !== "",
    max_concurrent: row.max_concurrent,
    max_queue: row.max_queue,
    queue_timeout_s: row.queue_timeout_s,
    enabled: row.enabled !== 0,
    requests_24h: (reqCount24h.get(hostOf(row.base_url)) as { n: number }).n,
    created_at: row.created_at,
    updated_at: row.updated_at,
  });

  const routeView = (row: ModelRouteRow) => ({
    id: row.id,
    pattern: row.pattern,
    upstream_id: row.upstream_id,
    upstream_name: row.upstream_name,
    upstream_enabled: row.upstream_enabled !== 0,
    rule_set_id: row.rule_set_id,
    rule_set_name: row.rule_set_name ?? null,
    enabled: row.enabled !== 0,
    created_at: row.created_at,
    updated_at: row.updated_at,
  });

  const routeViewOf = (id: number) => {
    const row = (listRoutes.all() as unknown as ModelRouteRow[]).find((r) => r.id === id);
    if (!row) throw notFound("model route not found");
    return routeView(row);
  };

  const encryptKeyOrThrow = (upstreamId: string, apiKey: unknown): string => {
    if (typeof apiKey !== "string") throw badRequest("api_key must be a string");
    const trimmed = apiKey.trim();
    if (trimmed === "") return "";
    if (trimmed.length > 512) throw badRequest("api_key must be at most 512 characters");
    const { key, error } = getMasterKey();
    if (error !== null) throw badRequest(error);
    if (key === null) {
      throw badRequest("HYSHYS_MASTER_KEY is not configured; set a 32-byte key in .env to store upstream API keys");
    }
    return encryptUpstreamKey(key, upstreamId, trimmed);
  };

  app.get("/api/upstreams", async () => {
    const { key } = getMasterKey();
    const rows = listUpstreams.all() as unknown as UpstreamRow[];
    return {
      master_key_configured: key !== null,
      upstreams: rows.map(upstreamView),
    };
  });

  app.post("/api/upstreams", async (req, reply) => {
    const body = objectBody(req.body);
    const id = body.id;
    if (!validUpstreamId(id)) {
      throw badRequest("id must be 1 to 40 characters: a-z, 0-9 or -, starting with a letter or digit");
    }
    if (!Object.hasOwn(body, "name")) throw badRequest("name must be 1 to 80 characters");
    if (!Object.hasOwn(body, "base_url")) throw badRequest("base_url is required");
    let f: UpstreamFields;
    try {
      f = readUpstreamFields(body, NEW_UPSTREAM_DEFAULTS);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("target_url")) {
        throw badRequest(err.message.replace(/^target_url/, "base_url"));
      }
      throw err;
    }
    const apiKeyEnc = Object.hasOwn(body, "api_key") && body.api_key !== undefined && body.api_key !== null
      ? encryptKeyOrThrow(id, body.api_key)
      : "";
    inTransaction(db, () => {
      if (findUpstream.get(id)) throw conflict("upstream id already exists");
      insertUpstream.run(
        id,
        f.name,
        f.base_url,
        apiKeyEnc,
        f.max_concurrent,
        f.max_queue,
        f.queue_timeout_s,
        f.enabled ? 1 : 0,
      );
    });
    reply.code(201);
    return upstreamView(findUpstream.get(id) as unknown as UpstreamRow);
  });

  app.put<{ Params: { id: string } }>("/api/upstreams/:id", async (req) => {
    const id = req.params.id;
    const body = objectBody(req.body);
    if (Object.hasOwn(body, "id") && body.id !== id) throw badRequest("id cannot be changed");
    inTransaction(db, () => {
      const row = findUpstream.get(id) as unknown as UpstreamRow | undefined;
      if (!row) throw notFound("upstream not found");
      let f: UpstreamFields;
      try {
        f = readUpstreamFields(body, {
          name: row.name,
          base_url: row.base_url,
          max_concurrent: row.max_concurrent,
          max_queue: row.max_queue,
          queue_timeout_s: row.queue_timeout_s,
          enabled: row.enabled !== 0,
        });
      } catch (err) {
        if (err instanceof Error && err.message.startsWith("target_url")) {
          throw badRequest(err.message.replace(/^target_url/, "base_url"));
        }
        throw err;
      }
      let apiKeyEnc = row.api_key_enc;
      if (body.clear_api_key === true) {
        apiKeyEnc = "";
      } else if (Object.hasOwn(body, "clear_api_key") && typeof body.clear_api_key !== "boolean") {
        throw badRequest("clear_api_key must be true or false");
      } else if (Object.hasOwn(body, "api_key") && body.api_key !== undefined && body.api_key !== null) {
        const next = encryptKeyOrThrow(id, body.api_key);
        if (next !== "") apiKeyEnc = next;
      }
      updateUpstream.run(
        f.name,
        f.base_url,
        apiKeyEnc,
        f.max_concurrent,
        f.max_queue,
        f.queue_timeout_s,
        f.enabled ? 1 : 0,
        id,
      );
    });
    return upstreamView(findUpstream.get(id) as unknown as UpstreamRow);
  });

  app.post("/api/upstreams/test", async (req) => {
    const body = objectBody(req.body);
    let baseUrl: string;
    try {
      baseUrl = normalizeUpstreamBaseUrl(validateTargetUrl(body.base_url));
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("target_url")) {
        throw badRequest(err.message.replace(/^target_url/, "base_url"));
      }
      throw err;
    }

    const type = typeof body.type === "string" ? body.type : "openai";
    if (!["anthropic", "openai", "ollama", "local-openai"].includes(type)) {
      throw badRequest("type must be one of: anthropic, openai, ollama, local-openai");
    }

    let apiKey = "";
    if (typeof body.api_key === "string" && body.api_key.trim() !== "") {
      apiKey = body.api_key.trim();
    } else if (typeof body.upstream_id === "string" && body.upstream_id.trim() !== "") {
      const row = findUpstream.get(body.upstream_id.trim()) as unknown as UpstreamRow | undefined;
      // A saved key is only ever sent to the URL it was saved for. Otherwise a caller could point base_url at
      // a server they control and read back a key the API never returns.
      if (row && row.api_key_enc !== "" && normalizeUpstreamBaseUrl(row.base_url) !== baseUrl) {
        return {
          ok: false,
          status: null,
          latency_ms: 0,
          models: [] as string[],
          message: "The saved API key is only used with its saved Base URL. Save the new URL first, or paste the key to test it.",
        };
      }
      if (row && row.api_key_enc !== "") {
        const { key, error } = getMasterKey();
        if (error !== null) {
          return { ok: false, status: null, latency_ms: 0, models: [] as string[], message: error };
        }
        if (key === null) {
          return {
            ok: false,
            status: null,
            latency_ms: 0,
            models: [] as string[],
            message: "HYSHYS_MASTER_KEY is not configured; cannot decrypt the saved API key.",
          };
        }
        try {
          apiKey = decryptUpstreamKey(key, row.id, row.api_key_enc);
        } catch {
          return {
            ok: false,
            status: null,
            latency_ms: 0,
            models: [] as string[],
            message: "Could not decrypt the saved API key with the current HYSHYS_MASTER_KEY.",
          };
        }
      }
    }

    const path = type === "ollama" ? "/api/tags" : "/v1/models";
    const probeUrl = `${baseUrl}${path}`;
    const headers: Record<string, string> = { accept: "application/json" };
    if (type === "anthropic") {
      if (apiKey !== "") headers["x-api-key"] = apiKey;
      headers["anthropic-version"] = "2023-06-01";
    } else if (apiKey !== "") {
      headers.authorization = `Bearer ${apiKey}`;
    }

    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      // redirect: "manual" so credentials are never forwarded to another host.
      const res = await fetchImpl(probeUrl, { method: "GET", headers, signal: controller.signal, redirect: "manual" });
      const latencyMs = Math.max(0, Date.now() - started);
      if (res.status >= 300 && res.status < 400) {
        return {
          ok: false,
          status: res.status,
          latency_ms: latencyMs,
          models: [] as string[],
          message: `Upstream redirected (HTTP ${res.status}). Use the final Base URL directly.`,
        };
      }
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          latency_ms: latencyMs,
          models: [] as string[],
          message:
            res.status === 401 || res.status === 403
              ? `Upstream rejected credentials (HTTP ${res.status}). Check the API key.`
              : `Upstream returned HTTP ${res.status} from ${path}.`,
        };
      }
      const models: string[] = [];
      try {
        const text = await res.text();
        if (text.length > MAX_PROBE_BODY) throw new Error("probe body too large");
        const json = JSON.parse(text) as {
          models?: { name?: unknown; model?: unknown }[];
          data?: { id?: unknown }[];
        };
        const seen = new Set<string>();
        const add = (value: unknown) => {
          if (typeof value === "string" && value.trim() !== "" && !seen.has(value.trim())) {
            seen.add(value.trim());
            models.push(value.trim());
          }
        };
        if (Array.isArray(json.models)) {
          for (const item of json.models) add(item.name ?? item.model);
        }
        if (Array.isArray(json.data)) {
          for (const item of json.data) add(item.id);
        }
        models.sort((a, b) => a.localeCompare(b));
      } catch {
        // Non-JSON 2xx still counts as reachable.
      }
      const capped = models.slice(0, 100);
      return {
        ok: true,
        status: res.status,
        latency_ms: latencyMs,
        models: capped,
        message:
          capped.length > 0
            ? `Connected in ${latencyMs} ms · ${capped.length} model${capped.length === 1 ? "" : "s"} found.`
            : `Connected in ${latencyMs} ms · no models listed.`,
      };
    } catch (err) {
      const latencyMs = Math.max(0, Date.now() - started);
      const aborted = err instanceof Error && err.name === "AbortError";
      return {
        ok: false,
        status: null,
        latency_ms: latencyMs,
        models: [] as string[],
        message: aborted
          ? "Connection timed out after 8 s."
          : `Could not reach ${probeUrl}. Check the URL, firewall, or Docker host address.`,
      };
    } finally {
      clearTimeout(timer);
    }
  });

  app.delete<{ Params: { id: string } }>("/api/upstreams/:id", async (req, reply) => {
    const id = req.params.id;
    inTransaction(db, () => {
      if (!findUpstream.get(id)) throw notFound("upstream not found");
      if ((countRoutesFor.get(id) as { n: number }).n > 0) {
        throw conflict("upstream is used by one or more model routes");
      }
      deleteUpstream.run(id);
    });
    return reply.code(204).send();
  });

  app.get("/api/model-routes", async () => {
    const rows = listRoutes.all() as unknown as ModelRouteRow[];
    rows.sort((a, b) => comparePatterns(a.pattern, b.pattern));
    return rows.map(routeView);
  });

  app.post("/api/model-routes", async (req, reply) => {
    const body = objectBody(req.body);
    const pattern = validateModelPattern(body.pattern);
    const upstreamId = body.upstream_id;
    if (!validUpstreamId(upstreamId)) throw badRequest("unknown upstream");
    let ruleSetId: number | null = null;
    if (Object.hasOwn(body, "rule_set_id") && body.rule_set_id !== null && body.rule_set_id !== undefined) {
      if (typeof body.rule_set_id !== "number" || !Number.isSafeInteger(body.rule_set_id)) {
        throw badRequest("rule_set_id must be null or the id of a rule set");
      }
      ruleSetId = body.rule_set_id;
    }
    const enabled = Object.hasOwn(body, "enabled") ? validateBool(body.enabled, "enabled") : true;
    const id = inTransaction(db, () => {
      if (findRouteByPattern.get(pattern)) throw conflict("model pattern already exists");
      if (!findUpstream.get(upstreamId)) throw badRequest("unknown upstream");
      if (ruleSetId !== null && !setExists.get(ruleSetId)) throw badRequest("unknown rule set");
      return Number(insertRoute.run(pattern, upstreamId, ruleSetId, enabled ? 1 : 0).lastInsertRowid);
    });
    reply.code(201);
    return routeViewOf(id);
  });

  app.put<{ Params: { id: string } }>("/api/model-routes/:id", async (req) => {
    const id = parseId(req.params.id);
    const body = objectBody(req.body);
    inTransaction(db, () => {
      const row = findRoute.get(id) as unknown as {
        id: number;
        pattern: string;
        upstream_id: string;
        rule_set_id: number | null;
        enabled: number;
      } | undefined;
      if (!row) throw notFound("model route not found");
      const pattern = Object.hasOwn(body, "pattern") ? validateModelPattern(body.pattern) : row.pattern;
      const upstreamId = Object.hasOwn(body, "upstream_id") ? body.upstream_id : row.upstream_id;
      if (typeof upstreamId !== "string" || !findUpstream.get(upstreamId)) throw badRequest("unknown upstream");
      let ruleSetId = row.rule_set_id;
      if (Object.hasOwn(body, "rule_set_id")) {
        if (body.rule_set_id === null) ruleSetId = null;
        else if (typeof body.rule_set_id !== "number" || !Number.isSafeInteger(body.rule_set_id)) {
          throw badRequest("rule_set_id must be null or the id of a rule set");
        } else ruleSetId = body.rule_set_id;
      }
      if (ruleSetId !== null && !setExists.get(ruleSetId)) throw badRequest("unknown rule set");
      const enabled = Object.hasOwn(body, "enabled") ? validateBool(body.enabled, "enabled") : row.enabled !== 0;
      const dup = findRouteByPattern.get(pattern) as { id: number } | undefined;
      if (dup && dup.id !== id) throw conflict("model pattern already exists");
      updateRoute.run(pattern, upstreamId, ruleSetId, enabled ? 1 : 0, id);
    });
    return routeViewOf(id);
  });

  app.delete<{ Params: { id: string } }>("/api/model-routes/:id", async (req, reply) => {
    const id = parseId(req.params.id);
    if (deleteRoute.run(id).changes === 0) throw notFound("model route not found");
    return reply.code(204).send();
  });
}

// Re-exported for config-transfer.ts.
export type { SQLInputValue };
