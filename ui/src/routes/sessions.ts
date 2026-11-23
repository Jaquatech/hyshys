import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { readFlag, readLimit, SqlWhere } from "../http.js";

interface SessionRow {
  id: string;
  client: string | null;
  model: string | null;
  upstream: string | null;
  first_ts: string;
  last_ts: string;
  events: number;
  hits: number;
  errors: number;
  active: number;
}

// Sessions (events grouped by session_id), newest activity first. A session is active when its
// last event is at most 30 minutes old. client, model and upstream come from its newest event.
export function registerSessions(app: FastifyInstance, db: DatabaseSync): void {
  app.get("/api/sessions", async (req) => {
    const q = req.query;
    const limit = readLimit(q);
    const where = new SqlWhere();
    if (readFlag(q, "active")) where.add("g.last_ts >= datetime('now', '-30 minutes')");

    const rows = db
      .prepare(
        "WITH g AS (SELECT session_id, MIN(ts) AS first_ts, MAX(ts) AS last_ts, COUNT(*) AS events, " +
          "COALESCE(SUM(hits),0) AS hits, COALESCE(SUM(CASE WHEN error IS NOT NULL THEN 1 ELSE 0 END),0) AS errors, " +
          "MAX(id) AS last_id FROM events WHERE session_id IS NOT NULL GROUP BY session_id) " +
          "SELECT g.session_id AS id, e.client, e.model, e.upstream, g.first_ts, g.last_ts, g.events, g.hits, g.errors, " +
          "(g.last_ts >= datetime('now', '-30 minutes')) AS active " +
          `FROM g JOIN events e ON e.id = g.last_id${where.sql} ORDER BY g.last_ts DESC, g.last_id DESC LIMIT ?`,
      )
      .all(...where.params, limit) as unknown as SessionRow[];

    return rows.map((r) => ({
      id: r.id,
      client: r.client,
      model: r.model,
      upstream: r.upstream,
      first_ts: r.first_ts,
      last_ts: r.last_ts,
      events: r.events,
      hits: r.hits,
      errors: r.errors,
      active: r.active === 1,
    }));
  });
}
