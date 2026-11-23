import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { pageOf, readFlag, readPaging, readString, readTime, SqlWhere } from "../http.js";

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
}

// Recent events (live listener metadata) with optional filters, plus the values for the filter menus.
export function registerEvents(app: FastifyInstance, db: DatabaseSync): void {
  const cols = "id, session_id, ts, client, model, hits, status, duration_ms, upstream, error";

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
    if (readFlag(q, "errors")) where.add("error IS NOT NULL");
    const since = readTime(q, "since");
    if (since !== undefined) where.add("ts >= ?", since);
    if (before !== null) where.add("id < ?", before);

    const rows = db
      .prepare(`SELECT ${cols} FROM events${where.sql} ORDER BY id DESC LIMIT ?`)
      .all(...where.params, limit + 1) as unknown as EventRow[];
    return pageOf(rows, limit);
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
