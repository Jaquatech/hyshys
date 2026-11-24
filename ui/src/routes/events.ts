import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { badRequest, pageOf, readFlag, readPaging, readString, readTime, SqlWhere } from "../http.js";

interface EventRow {
  id: number;
  session_id: string | null;
  ts: string;
  client: string | null;
  model: string | null;
  hits: number;
  status: number | null;
  duration_ms: number | null;
  upstream: string | null;
  error: string | null;
  error_detail: string | null;
  hit_rules?: HitRule[];
}

export interface HitRule {
  rule_name: string;
  label: string;
  hits: number;
}

// The classes of the `status` filter. `rejected` covers requests the handler refused, not upstream answers.
const STATUS_FILTERS = new Map<string, string>([
  ["ok", "status BETWEEN 200 AND 299"],
  ["4xx", "status BETWEEN 400 AND 499"],
  ["5xx", "status BETWEEN 500 AND 599"],
  ["rejected", "error IN ('rejected', 'not_implemented')"],
]);

// Recent events (live listener metadata) with optional filters, plus the values for the filter menus.
export function registerEvents(app: FastifyInstance, db: DatabaseSync): void {
  // Databases migrated by an older proxy have no error_detail column; read it as NULL then.
  // Checked once here, when the app is built.
  const hasErrorDetail = (db.prepare("PRAGMA table_info(events)").all() as { name: string }[]).some(
    (c) => c.name === "error_detail",
  );
  const cols =
    "id, session_id, ts, client, model, hits, status, duration_ms, upstream, error, " +
    (hasErrorDetail ? "error_detail" : "NULL AS error_detail");
  // One query per page: the rule hits of every event id in the JSON array.
  const hitRules = db.prepare(
    "SELECT event_id, rule_name, label, hits FROM event_rules WHERE event_id IN (SELECT value FROM json_each(?)) " +
      "ORDER BY event_id, hits DESC, rule_name",
  );

  app.get("/api/events", async (req) => {
    const q = req.query;
    const { limit, before } = readPaging(q);
    const where = new SqlWhere();
    const client = readString(q, "client");
    if (client !== undefined) where.add("client = ?", client);
    const model = readString(q, "model");
    if (model !== undefined) where.add("model = ?", model);
    const session = readString(q, "session");
    if (session !== undefined) where.add("session_id = ?", session);
    const upstream = readString(q, "upstream");
    if (upstream !== undefined) where.add("upstream = ?", upstream);
    const status = readString(q, "status", 10);
    if (status !== undefined) {
      const clause = STATUS_FILTERS.get(status);
      if (clause === undefined) throw badRequest("status must be one of ok, 4xx, 5xx, rejected");
      where.add(clause);
    }
    if (readFlag(q, "errors")) where.add("error IS NOT NULL");
    const since = readTime(q, "since");
    if (since !== undefined) where.add("ts >= ?", since);
    if (before !== null) where.add("id < ?", before);

    const rows = db
      .prepare(`SELECT ${cols} FROM events${where.sql} ORDER BY id DESC LIMIT ?`)
      .all(...where.params, limit + 1) as unknown as EventRow[];
    const page = pageOf(rows, limit);

    const byEvent = new Map<number, HitRule[]>();
    if (page.items.length > 0) {
      const ids = JSON.stringify(page.items.map((r) => r.id));
      for (const hit of hitRules.all(ids) as unknown as ({ event_id: number } & HitRule)[]) {
        const list = byEvent.get(hit.event_id) ?? [];
        list.push({ rule_name: hit.rule_name, label: hit.label, hits: hit.hits });
        byEvent.set(hit.event_id, list);
      }
    }
    for (const row of page.items) row.hit_rules = byEvent.get(row.id) ?? [];
    return page;
  });

  // Distinct non-empty values for the filter menus, sorted, at most 200 each.
  const distinct = (column: string, tables: string[]) =>
    db.prepare(
      tables.map((t) => `SELECT ${column} AS v FROM ${t} WHERE ${column} IS NOT NULL AND ${column} <> ''`).join(" UNION ") +
        " ORDER BY v LIMIT 200",
    );
  const clients = distinct("client", ["events", "debug_events"]);
  const models = distinct("model", ["events", "debug_events"]);
  const upstreams = distinct("upstream", ["events"]);
  const values = (stmt: ReturnType<typeof distinct>): string[] =>
    (stmt.all() as { v: string }[]).map((r) => r.v);

  app.get("/api/filters", async () => ({
    clients: values(clients),
    models: values(models),
    upstreams: values(upstreams),
  }));
}
