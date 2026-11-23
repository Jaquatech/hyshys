import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { pageOf, readPaging } from "../http.js";

interface EventRow {
  id: number;
  session_id: string | null;
  ts: string;
  client: string | null;
  model: string | null;
  hits: number;
  status: number | null;
  duration_ms: number | null;
}

// Recent events (live listener metadata) and simple counters for the dashboard.
export function registerEvents(app: FastifyInstance, db: DatabaseSync): void {
  const cols = "id, session_id, ts, client, model, hits, status, duration_ms";
  const newest = db.prepare(`SELECT ${cols} FROM events ORDER BY id DESC LIMIT ?`);
  const before = db.prepare(`SELECT ${cols} FROM events WHERE id < ? ORDER BY id DESC LIMIT ?`);

  const eventsTotal = db.prepare("SELECT COUNT(*) AS n FROM events");
  const eventsLastHour = db.prepare("SELECT COUNT(*) AS n FROM events WHERE ts >= datetime('now','-1 hour')");
  const hitsTotal = db.prepare("SELECT COALESCE(SUM(hits),0) AS n FROM events");
  const debugTotal = db.prepare("SELECT COUNT(*) AS n FROM debug_events");
  const sessionsTotal = db.prepare("SELECT COUNT(*) AS n FROM sessions");
  const topModels = db.prepare(
    "SELECT model, COUNT(*) AS count FROM events WHERE model IS NOT NULL AND model <> '' " +
      "GROUP BY model ORDER BY count DESC, model ASC LIMIT 5",
  );

  const scalar = (stmt: { get(): unknown }): number => (stmt.get() as { n: number }).n;

  app.get("/api/events", async (req) => {
    const { limit, before: cursor } = readPaging(req.query);
    const rows = (
      cursor === null ? newest.all(limit + 1) : before.all(cursor, limit + 1)
    ) as unknown as EventRow[];
    return pageOf(rows, limit);
  });

  app.get("/api/stats", async () => ({
    events_total: scalar(eventsTotal),
    events_last_hour: scalar(eventsLastHour),
    hits_total: scalar(hitsTotal),
    debug_total: scalar(debugTotal),
    sessions_total: scalar(sessionsTotal),
    top_models: (topModels.all() as unknown as { model: string; count: number }[]).map((r) => ({
      model: r.model,
      count: r.count,
    })),
  }));
}
