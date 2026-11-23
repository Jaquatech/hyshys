import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { badRequest, readString } from "../http.js";

const DEFAULT_HOURS = 24;
const MAX_HOURS = 168;
const TOP_RULES = 8;
const TOP_UPSTREAMS = 10;

interface Totals {
  events: number;
  hits: number;
  errors: number;
  avg_ms: number | null;
}

interface HourRow {
  bucket: string;
  events: number;
  hits: number;
  errors: number;
}

// `hours` is optional (default 24); anything other than a whole number from 1 to 168 is a 400.
export function readHours(query: unknown): number {
  const raw = readString(query, "hours", 10);
  if (raw === undefined) return DEFAULT_HOURS;
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || n < 1 || n > MAX_HOURS) {
    throw badRequest(`hours must be a whole number from 1 to ${MAX_HOURS}`);
  }
  return n;
}

// One entry per hour, oldest first, ending with the current hour. Hours without events are zeros.
function hourSeries(rows: HourRow[], hours: number, now: Date) {
  const byBucket = new Map(rows.map((r) => [r.bucket, r]));
  const currentHour = new Date(now);
  currentHour.setUTCMinutes(0, 0, 0);
  const series = [];
  for (let i = hours - 1; i >= 0; i--) {
    const start = new Date(currentHour.getTime() - i * 3_600_000);
    const key = start.toISOString().slice(0, 19).replace("T", " ");
    const row = byBucket.get(key);
    series.push({
      ts: start.toISOString(),
      events: row?.events ?? 0,
      hits: row?.hits ?? 0,
      errors: row?.errors ?? 0,
    });
  }
  return series;
}

// Dashboard counters. Window fields cover `ts >= datetime('now', '-N hours')`.
export function registerStats(app: FastifyInstance, db: DatabaseSync): void {
  const scalar = (sql: string): number => (db.prepare(sql).get() as { n: number }).n;
  const eventsTotal = "SELECT COUNT(*) AS n FROM events";
  const eventsLastHour = "SELECT COUNT(*) AS n FROM events WHERE ts >= datetime('now','-1 hour')";
  const hitsTotal = "SELECT COALESCE(SUM(hits),0) AS n FROM events";
  const debugTotal = "SELECT COUNT(*) AS n FROM debug_events";
  const sessionsTotal = "SELECT COUNT(*) AS n FROM sessions";
  const sessionsActive =
    "SELECT COUNT(DISTINCT session_id) AS n FROM events WHERE session_id IS NOT NULL AND ts >= datetime('now','-30 minutes')";
  const topModels = db.prepare(
    "SELECT model, COUNT(*) AS count FROM events WHERE model IS NOT NULL AND model <> '' " +
      "GROUP BY model ORDER BY count DESC, model ASC LIMIT 5",
  );

  const totals = db.prepare(
    "SELECT COUNT(*) AS events, COALESCE(SUM(hits),0) AS hits, " +
      "COALESCE(SUM(CASE WHEN error IS NOT NULL THEN 1 ELSE 0 END),0) AS errors, " +
      "ROUND(AVG(duration_ms),1) AS avg_ms FROM events WHERE ts >= datetime('now', ?)",
  );
  const hourly = db.prepare(
    "SELECT strftime('%Y-%m-%d %H:00:00', ts) AS bucket, COUNT(*) AS events, COALESCE(SUM(hits),0) AS hits, " +
      "COALESCE(SUM(CASE WHEN error IS NOT NULL THEN 1 ELSE 0 END),0) AS errors " +
      "FROM events WHERE ts >= datetime('now', ?) GROUP BY bucket",
  );
  // Label of the newest row for each rule in the window.
  const topRules = db.prepare(
    "SELECT er.rule_name AS rule_name, " +
      "(SELECT x.label FROM event_rules x JOIN events xe ON xe.id = x.event_id " +
      "WHERE x.rule_name = er.rule_name AND xe.ts >= datetime('now', ?) ORDER BY x.event_id DESC LIMIT 1) AS label, " +
      "SUM(er.hits) AS hits, COUNT(*) AS events " +
      "FROM event_rules er JOIN events e ON e.id = er.event_id " +
      "WHERE e.ts >= datetime('now', ?) GROUP BY er.rule_name ORDER BY hits DESC, er.rule_name ASC LIMIT ?",
  );
  const upstreams = db.prepare(
    "SELECT COALESCE(upstream,'') AS upstream, COALESCE(model,'') AS model, COUNT(*) AS count, " +
      "COALESCE(SUM(CASE WHEN error IS NOT NULL THEN 1 ELSE 0 END),0) AS errors, " +
      "ROUND(AVG(duration_ms),1) AS avg_ms FROM events WHERE ts >= datetime('now', ?) " +
      "GROUP BY COALESCE(upstream,''), COALESCE(model,'') ORDER BY count DESC, upstream ASC, model ASC LIMIT ?",
  );

  app.get("/api/stats", async (req) => {
    const hours = readHours(req.query);
    const window = `-${hours} hours`;
    const win = totals.get(window) as unknown as Totals;

    return {
      events_total: scalar(eventsTotal),
      events_last_hour: scalar(eventsLastHour),
      hits_total: scalar(hitsTotal),
      debug_total: scalar(debugTotal),
      sessions_total: scalar(sessionsTotal),
      top_models: (topModels.all() as unknown as { model: string; count: number }[]).map((r) => ({
        model: r.model,
        count: r.count,
      })),
      window_hours: hours,
      sessions_active: scalar(sessionsActive),
      events_window: win.events,
      hits_window: win.hits,
      errors_window: win.errors,
      avg_duration_ms: win.avg_ms,
      series: hourSeries(hourly.all(window) as unknown as HourRow[], hours, new Date()),
      top_rules: topRules.all(window, window, TOP_RULES),
      upstreams: upstreams.all(window, TOP_UPSTREAMS),
    };
  });
}
