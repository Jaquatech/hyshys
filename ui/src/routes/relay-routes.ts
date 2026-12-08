import type { FastifyInstance } from "fastify";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { badRequest, conflict, inTransaction, notFound, objectBody } from "../http.js";

// Relay routes (db/schema.sql `relay_routes`): admin-defined targets for the future relay listener. Nothing is
// forwarded from here. The target URL is set by admins only and may point at private or local addresses.
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const METHOD_ORDER = ["GET", "POST", "PUT", "PATCH", "DELETE"];

interface RouteRow {
  id: string;
  name: string;
  target_url: string;
  methods: string;
  rule_set_id: number | null;
  require_key: number;
  dry_run: number;
  enabled: number;
  max_body_kb: number;
  timeout_s: number;
  use_client_set: number;
  created_at: string;
  updated_at: string;
  rule_set_name: string | null;
  requests_24h: number;
}

export interface RouteFields {
  name: string;
  target_url: string;
  methods: string[];
  rule_set_id: number | null;
  require_key: boolean;
  dry_run: boolean;
  enabled: boolean;
  max_body_kb: number;
  timeout_s: number;
  use_client_set: boolean;
}

function validateName(v: unknown): string {
  if (typeof v !== "string" || v.length < 1 || v.length > 80) throw badRequest("name must be 1 to 80 characters");
  return v;
}

export function validateTargetUrl(v: unknown): string {
  const msg = "target_url must be an http or https URL without user info, query or fragment";
  if (typeof v !== "string") throw badRequest(msg);
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    throw badRequest(msg);
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.host === "") throw badRequest(msg);
  if (url.username !== "" || url.password !== "") throw badRequest(msg);
  // new URL drops an empty "?" or "#", so look at the text too.
  if (url.search !== "" || url.hash !== "" || v.includes("?") || v.includes("#")) throw badRequest(msg);
  return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
}

function validateMethods(v: unknown): string[] {
  if (!Array.isArray(v) || v.length === 0 || v.some((m) => typeof m !== "string")) {
    throw badRequest("methods must be a non-empty list of GET, POST, PUT, PATCH, DELETE");
  }
  const upper = new Set((v as string[]).map((m) => m.toUpperCase()));
  if ([...upper].some((m) => !METHOD_ORDER.includes(m))) {
    throw badRequest("methods must be a non-empty list of GET, POST, PUT, PATCH, DELETE");
  }
  return METHOD_ORDER.filter((m) => upper.has(m));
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

// Validates the fields present in `body` on top of `base` (defaults for a new route, the stored row for a change).
// Also used by the config import (config-transfer.ts).
export function readRouteFields(body: Record<string, unknown>, base: RouteFields): RouteFields {
  const has = (k: string) => Object.hasOwn(body, k);
  let ruleSet = base.rule_set_id;
  if (has("rule_set_id")) {
    const v = body.rule_set_id;
    if (v !== null && (typeof v !== "number" || !Number.isSafeInteger(v))) {
      throw badRequest("rule_set_id must be null or the id of a rule set");
    }
    ruleSet = v as number | null;
  }
  return {
    name: has("name") ? validateName(body.name) : base.name,
    target_url: has("target_url") ? validateTargetUrl(body.target_url) : base.target_url,
    methods: has("methods") ? validateMethods(body.methods) : base.methods,
    rule_set_id: ruleSet,
    require_key: has("require_key") ? validateBool(body.require_key, "require_key") : base.require_key,
    dry_run: has("dry_run") ? validateBool(body.dry_run, "dry_run") : base.dry_run,
    enabled: has("enabled") ? validateBool(body.enabled, "enabled") : base.enabled,
    max_body_kb: has("max_body_kb") ? validateInt(body.max_body_kb, "max_body_kb", 1, 10240) : base.max_body_kb,
    timeout_s: has("timeout_s") ? validateInt(body.timeout_s, "timeout_s", 1, 300) : base.timeout_s,
    use_client_set: has("use_client_set") ? validateBool(body.use_client_set, "use_client_set") : base.use_client_set,
  };
}

export const NEW_ROUTE_DEFAULTS: RouteFields = {
  name: "",
  target_url: "",
  methods: ["POST", "PUT", "PATCH"],
  rule_set_id: null,
  require_key: false,
  dry_run: false,
  enabled: true,
  max_body_kb: 1024,
  timeout_s: 30,
  use_client_set: false,
};

export const validRouteId = (v: unknown): v is string => typeof v === "string" && ID_RE.test(v);

export function registerRelayRoutes(app: FastifyInstance, db: DatabaseSync): void {
  // A file made before rl05 has no use_client_set column (the proxy adds it when it opens the file; this covers
  // an admin API that starts first).
  const cols = db.prepare("PRAGMA table_info(relay_routes)").all() as unknown as { name: string }[];
  if (cols.length > 0 && !cols.some((c) => c.name === "use_client_set")) {
    db.exec("ALTER TABLE relay_routes ADD COLUMN use_client_set INTEGER NOT NULL DEFAULT 0");
  }
  const list = db.prepare(`
    SELECT r.*, s.name AS rule_set_name,
      (SELECT COUNT(*) FROM events e WHERE e.mode = 'relay' AND e.route_id = r.id
         AND e.ts >= datetime('now', '-24 hours')) AS requests_24h
    FROM relay_routes r LEFT JOIN rule_sets s ON s.id = r.rule_set_id
    ORDER BY r.name COLLATE NOCASE, r.id`);
  const findRow = db.prepare("SELECT * FROM relay_routes WHERE id = ?");
  const setExists = db.prepare("SELECT 1 FROM rule_sets WHERE id = ?");
  const insert = db.prepare(`INSERT INTO relay_routes
    (id, name, target_url, methods, rule_set_id, require_key, dry_run, enabled, max_body_kb, timeout_s, use_client_set)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const update = db.prepare(`UPDATE relay_routes SET name = ?, target_url = ?, methods = ?, rule_set_id = ?,
    require_key = ?, dry_run = ?, enabled = ?, max_body_kb = ?, timeout_s = ?, use_client_set = ?, updated_at = datetime('now')
    WHERE id = ?`);
  const remove = db.prepare("DELETE FROM relay_routes WHERE id = ?");

  const view = (row: RouteRow) => ({
    id: row.id,
    name: row.name,
    target_url: row.target_url,
    methods: row.methods.split(",").filter((m) => m !== ""),
    rule_set_id: row.rule_set_id,
    rule_set_name: row.rule_set_name ?? null,
    require_key: row.require_key !== 0,
    dry_run: row.dry_run !== 0,
    enabled: row.enabled !== 0,
    max_body_kb: row.max_body_kb,
    timeout_s: row.timeout_s,
    use_client_set: row.use_client_set !== 0,
    requests_24h: row.requests_24h,
    created_at: row.created_at,
    updated_at: row.updated_at,
  });

  const viewOf = (id: string) => {
    const row = (list.all() as unknown as RouteRow[]).find((r) => r.id === id);
    if (!row) throw notFound("route not found");
    return view(row);
  };

  const readFields = readRouteFields;

  const params = (f: RouteFields): SQLInputValue[] => [
    f.name,
    f.target_url,
    f.methods.join(","),
    f.rule_set_id,
    f.require_key ? 1 : 0,
    f.dry_run ? 1 : 0,
    f.enabled ? 1 : 0,
    f.max_body_kb,
    f.timeout_s,
    f.use_client_set ? 1 : 0,
  ];

  const checkRuleSet = (id: number | null): void => {
    if (id !== null && !setExists.get(id)) throw badRequest("unknown rule set");
  };

  app.get("/api/relay-routes", async () => (list.all() as unknown as RouteRow[]).map(view));

  app.post("/api/relay-routes", async (req, reply) => {
    const body = objectBody(req.body);
    const id = body.id;
    if (typeof id !== "string" || !ID_RE.test(id)) {
      throw badRequest("id must be 1 to 40 characters: a-z, 0-9 or -, starting with a letter or digit");
    }
    if (!Object.hasOwn(body, "name")) throw badRequest("name must be 1 to 80 characters");
    if (!Object.hasOwn(body, "target_url")) throw badRequest("target_url is required");
    const f = readFields(body, {
      name: "",
      target_url: "",
      methods: ["POST", "PUT", "PATCH"],
      rule_set_id: null,
      require_key: false,
      dry_run: false,
      enabled: true,
      max_body_kb: 1024,
      timeout_s: 30,
      use_client_set: false,
    });
    inTransaction(db, () => {
      if (findRow.get(id)) throw conflict("route id already exists");
      checkRuleSet(f.rule_set_id);
      insert.run(id, ...params(f));
    });
    reply.code(201);
    return viewOf(id);
  });

  app.put<{ Params: { id: string } }>("/api/relay-routes/:id", async (req) => {
    const id = req.params.id;
    const body = objectBody(req.body);
    if (Object.hasOwn(body, "id") && body.id !== id) throw badRequest("id cannot be changed");
    inTransaction(db, () => {
      const row = findRow.get(id) as unknown as RouteRow | undefined;
      if (!row) throw notFound("route not found");
      const f = readFields(body, {
        name: row.name,
        target_url: row.target_url,
        methods: row.methods.split(",").filter((m) => m !== ""),
        rule_set_id: row.rule_set_id,
        require_key: row.require_key !== 0,
        dry_run: row.dry_run !== 0,
        enabled: row.enabled !== 0,
        max_body_kb: row.max_body_kb,
        timeout_s: row.timeout_s,
        use_client_set: row.use_client_set !== 0,
      });
      checkRuleSet(f.rule_set_id);
      update.run(...params(f), id);
    });
    return viewOf(id);
  });

  app.delete<{ Params: { id: string } }>("/api/relay-routes/:id", async (req, reply) => {
    if (remove.run(req.params.id).changes === 0) throw notFound("route not found");
    return reply.code(204).send();
  });
}
