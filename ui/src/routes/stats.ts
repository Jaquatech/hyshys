import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { badRequest, readString } from "../http.js";

const DEFAULT_HOURS = 24;
const MAX_HOURS = 720;
const TOP_RULES = 8;
const TOP_UPSTREAMS = 10;
const MAX_CLIENTS = 50;
const MAX_FLOW_UPSTREAMS = 20;
const MAX_LABELS = 50;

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

// `hours` is optional (default 24); anything other than a whole number from 1 to 720 (30 days) is a 400.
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
  // Number of rule build errors the proxy reports on /rules/status; 0 when it does not answer. The admin API's own
  // relay route is called in process (the session cookie is passed on, so sign-in applies), which keeps this route
  // free of proxy URL settings.
  const ruleErrors = async (cookie: string | undefined): Promise<number> => {
    try {
      const res = await app.inject({
        method: "GET",
        url: "/api/rules/status",
        headers: cookie ? { cookie } : {},
      });
      if (res.statusCode !== 200) return 0;
      const body = JSON.parse(res.body) as { errors?: unknown };
      return Array.isArray(body.errors) ? body.errors.length : 0;
    } catch {
      return 0;
    }
  };

  const hasTable = (name: string): boolean =>
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;
  const hasEventCol = (col: string): boolean =>
    (db.prepare("PRAGMA table_info(events)").all() as unknown as { name: string }[]).some((c) => c.name === col);
  const hasShadow = (): boolean => hasEventCol("shadow");
  const hasShadowRej = (): boolean => hasTable("shadow_rejections");

  const scalar = (sql: string): number => (db.prepare(sql).get() as { n: number }).n;
  const eventsTotal = "SELECT COUNT(*) AS n FROM events";
  const eventsLastHour = "SELECT COUNT(*) AS n FROM events WHERE ts >= datetime('now','-1 hour')";
  const debugTotal = "SELECT COUNT(*) AS n FROM debug_events";
  const sessionsTotal = "SELECT COUNT(*) AS n FROM sessions";
  const sessionsActive =
    "SELECT COUNT(DISTINCT session_id) AS n FROM events WHERE session_id IS NOT NULL AND ts >= datetime('now','-30 minutes')";
  const topModels = db.prepare(
    "SELECT model, COUNT(*) AS count FROM events WHERE model IS NOT NULL AND model <> '' " +
      "GROUP BY model ORDER BY count DESC, model ASC LIMIT 5",
  );

  // Enforce vs shadow hit expression: keeps legacy databases without events.shadow working.
  const enforcedHit = (alias = "") => (hasShadow() ? `CASE WHEN ${alias}shadow = 0 THEN ${alias}hits ELSE 0 END` : `${alias}hits`);
  const shadowHit = (alias = "") => (hasShadow() ? `CASE WHEN ${alias}shadow = 1 THEN ${alias}hits ELSE 0 END` : "0");
  const enforcedCond = (alias = "") => (hasShadow() ? ` AND ${alias}shadow = 0` : "");
  const shadowCond = (alias = "") => (hasShadow() ? ` AND ${alias}shadow = 1` : " AND 1 = 0");

  const upstreams = db.prepare(
    "SELECT COALESCE(upstream,'') AS upstream, COALESCE(model,'') AS model, COUNT(*) AS count, " +
      "COALESCE(SUM(CASE WHEN error IS NOT NULL THEN 1 ELSE 0 END),0) AS errors, " +
      "ROUND(AVG(duration_ms),1) AS avg_ms FROM events WHERE ts >= datetime('now', ?) " +
      "GROUP BY COALESCE(upstream,''), COALESCE(model,'') ORDER BY count DESC, upstream ASC, model ASC LIMIT ?",
  );

  const byUpstream = db.prepare(
    "SELECT COALESCE(upstream,'') AS upstream, COALESCE(model,'') AS model, COUNT(*) AS requests " +
      "FROM events WHERE ts >= datetime('now', ?) " +
      "GROUP BY COALESCE(upstream,''), COALESCE(model,'') ORDER BY requests DESC, upstream ASC, model ASC LIMIT ?",
  );

  app.get("/api/stats", async (req) => {
    const hours = readHours(req.query);
    const window = `-${hours} hours`;
    const withShadow = hasShadow();
    const withEventSet = hasEventCol("rule_set");

    const hitsTotal = scalar(`SELECT COALESCE(SUM(${enforcedHit()}),0) AS n FROM events`);
    const wouldHushTotal = withShadow
      ? scalar("SELECT COALESCE(SUM(CASE WHEN shadow = 1 THEN hits ELSE 0 END),0) AS n FROM events")
      : 0;

    const win = db
      .prepare(
        `SELECT COUNT(*) AS events, COALESCE(SUM(${enforcedHit()}),0) AS hits, ` +
          `COALESCE(SUM(CASE WHEN error IS NOT NULL THEN 1 ELSE 0 END),0) AS errors, ` +
          `ROUND(AVG(duration_ms),1) AS avg_ms FROM events WHERE ts >= datetime('now', ?)`,
      )
      .get(window) as unknown as Totals;

    const shadowWin = withShadow
      ? (db
          .prepare(
            "SELECT COUNT(*) AS events, COALESCE(SUM(hits),0) AS hits FROM events WHERE shadow = 1 AND ts >= datetime('now', ?)",
          )
          .get(window) as unknown as { events: number; hits: number })
      : { events: 0, hits: 0 };

    const previous = db
      .prepare(
        `SELECT COUNT(*) AS events, COALESCE(SUM(${enforcedHit()}),0) AS hits, ` +
          `COALESCE(SUM(CASE WHEN error IS NOT NULL THEN 1 ELSE 0 END),0) AS errors, ` +
          `ROUND(AVG(duration_ms),1) AS avg_ms FROM events ` +
          `WHERE ts >= datetime('now', ?) AND ts < datetime('now', ?)`,
      )
      .get(`-${2 * hours} hours`, window) as unknown as Totals;

    const hourlyRows = db
      .prepare(
        `SELECT strftime('%Y-%m-%d %H:00:00', ts) AS bucket, COUNT(*) AS events, ` +
          `COALESCE(SUM(${enforcedHit()}),0) AS hits, ` +
          `COALESCE(SUM(CASE WHEN error IS NOT NULL THEN 1 ELSE 0 END),0) AS errors ` +
          `FROM events WHERE ts >= datetime('now', ?) GROUP BY bucket`,
      )
      .all(window) as unknown as HourRow[];

    const topRules = db
      .prepare(
        `SELECT er.rule_name AS rule_name, ` +
          `(SELECT x.label FROM event_rules x JOIN events xe ON xe.id = x.event_id ` +
          `WHERE x.rule_name = er.rule_name AND xe.ts >= datetime('now', ?)${enforcedCond("xe.")} ORDER BY x.event_id DESC LIMIT 1) AS label, ` +
          `SUM(er.hits) AS hits, COUNT(*) AS events ` +
          `FROM event_rules er JOIN events e ON e.id = er.event_id ` +
          `WHERE e.ts >= datetime('now', ?)${enforcedCond("e.")} GROUP BY er.rule_name ORDER BY hits DESC, er.rule_name ASC LIMIT ?`,
      )
      .all(window, window, TOP_RULES);

    const clientRows = db
      .prepare(
        `SELECT COALESCE(e.client,'') AS client, COUNT(*) AS requests, COALESCE(SUM(${enforcedHit("e.")}),0) AS hits, ` +
          `COALESCE(SUM(CASE WHEN e.error IS NOT NULL THEN 1 ELSE 0 END),0) AS errors, ` +
          (withEventSet
            ? "COALESCE((SELECT x.rule_set FROM events x WHERE COALESCE(x.client,'') = COALESCE(e.client,'') " +
              "AND x.rule_set IS NOT NULL AND x.rule_set <> '' ORDER BY x.id DESC LIMIT 1), rs.name, 'default') AS rule_set, "
            : "COALESCE(rs.name,'default') AS rule_set, ") +
          "EXISTS(SELECT 1 FROM client_keys k WHERE k.client = e.client AND k.revoked_at IS NULL) AS has_key " +
          "FROM events e LEFT JOIN client_rule_sets crs ON crs.client = e.client " +
          "LEFT JOIN rule_sets rs ON rs.id = crs.rule_set_id " +
          "WHERE e.ts >= datetime('now', ?) " +
          "GROUP BY COALESCE(e.client,'') ORDER BY requests DESC, client ASC LIMIT ?",
      )
      .all(window, MAX_CLIENTS) as unknown as { has_key: number }[];

    const byLabel = db
      .prepare(
        `SELECT er.label AS label, SUM(er.hits) AS hits FROM event_rules er JOIN events e ON e.id = er.event_id ` +
          `WHERE e.ts >= datetime('now', ?)${enforcedCond("e.")} GROUP BY er.label ORDER BY hits DESC, er.label ASC LIMIT ?`,
      )
      .all(window, MAX_LABELS);

    const wouldHushByLabel = withShadow
      ? db
          .prepare(
            "SELECT er.label AS label, SUM(er.hits) AS hits FROM event_rules er JOIN events e ON e.id = er.event_id " +
              "WHERE e.ts >= datetime('now', ?) AND e.shadow = 1 GROUP BY er.label ORDER BY hits DESC, er.label ASC LIMIT ?",
          )
          .all(window, MAX_LABELS)
      : [];

    const wouldHushByClient = withShadow
      ? db
          .prepare(
            `SELECT COALESCE(client,'') AS client, COUNT(*) AS shadow_requests, COALESCE(SUM(${shadowHit()}),0) AS would_hush ` +
              `FROM events WHERE ts >= datetime('now', ?) AND shadow = 1 ` +
              `GROUP BY COALESCE(client,'') ORDER BY shadow_requests DESC, client ASC LIMIT ?`,
          )
          .all(window, MAX_CLIENTS)
      : [];

    return {
      events_total: scalar(eventsTotal),
      events_last_hour: scalar(eventsLastHour),
      hits_total: hitsTotal,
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
      shadow_events_window: shadowWin.events,
      would_hush_total: wouldHushTotal,
      would_hush_window: shadowWin.hits,
      errors_window: win.errors,
      avg_duration_ms: win.avg_ms,
      series: hourSeries(hourlyRows, hours, new Date()),
      top_rules: topRules,
      upstreams: upstreams.all(window, TOP_UPSTREAMS),
      by_client: clientRows.map((r) => ({ ...r, has_key: Number(r.has_key) === 1 })),
      by_upstream: byUpstream.all(window, MAX_FLOW_UPSTREAMS),
      by_label: byLabel,
      would_hush_by_label: wouldHushByLabel,
      would_hush_by_client: wouldHushByClient,
      previous: {
        events: previous.events,
        hits: previous.hits,
        errors: previous.errors,
        avg_duration_ms: previous.avg_ms,
      },
      rule_errors: await ruleErrors(req.headers.cookie),
    };
  });

  // Shadow mode summary for pilot review (eu06): counts only, never prompt text or secret values.
  app.get("/api/shadow/summary", async (req) => {
    const hours = readHours(req.query);
    const window = `-${hours} hours`;
    if (!hasShadow()) {
      return {
        window_hours: hours,
        events: 0,
        hushed: 0,
        would_hush: 0,
        by_rule: [],
        by_client: [],
        context_rejected: [],
        top_rules: [],
      };
    }

    const withEventSet = hasEventCol("rule_set");
    const totals = db
      .prepare(
        `SELECT ` +
          `COALESCE(SUM(CASE WHEN shadow = 1 THEN 1 ELSE 0 END),0) AS events, ` +
          `COALESCE(SUM(CASE WHEN shadow = 0 THEN hits ELSE 0 END),0) AS hushed, ` +
          `COALESCE(SUM(CASE WHEN shadow = 1 THEN hits ELSE 0 END),0) AS would_hush ` +
          `FROM events WHERE ts >= datetime('now', ?)`,
      )
      .get(window) as unknown as { events: number; hushed: number; would_hush: number };

    const hitRows = db
      .prepare(
        `SELECT er.rule_name AS rule_name, ` +
          `(SELECT x.label FROM event_rules x JOIN events xe ON xe.id = x.event_id ` +
          `WHERE x.rule_name = er.rule_name AND xe.ts >= datetime('now', ?) AND xe.shadow = 1 ORDER BY x.event_id DESC LIMIT 1) AS label, ` +
          `SUM(er.hits) AS would_hush, COUNT(*) AS events ` +
          `FROM event_rules er JOIN events e ON e.id = er.event_id ` +
          `WHERE e.ts >= datetime('now', ?)${shadowCond("e.")} GROUP BY er.rule_name ORDER BY would_hush DESC, er.rule_name ASC`,
      )
      .all(window, window) as unknown as { rule_name: string; label: string; would_hush: number; events: number }[];

    const rejRows = hasShadowRej()
      ? (db
          .prepare(
            "SELECT sr.rule_name AS rule_name, SUM(sr.rejected) AS rejected, COUNT(*) AS events " +
              "FROM shadow_rejections sr JOIN events e ON e.id = sr.event_id " +
              "WHERE e.ts >= datetime('now', ?) AND e.shadow = 1 " +
              "GROUP BY sr.rule_name ORDER BY rejected DESC, sr.rule_name ASC",
          )
          .all(window) as unknown as { rule_name: string; rejected: number; events: number }[])
      : [];

    const byRuleMap = new Map<
      string,
      { rule_name: string; label: string; would_hush: number; events: number; context_rejected: number }
    >();
    for (const r of hitRows) {
      byRuleMap.set(r.rule_name, {
        rule_name: r.rule_name,
        label: r.label,
        would_hush: r.would_hush,
        events: r.events,
        context_rejected: 0,
      });
    }
    for (const r of rejRows) {
      const existing = byRuleMap.get(r.rule_name);
      if (existing) {
        existing.context_rejected = r.rejected;
      } else {
        byRuleMap.set(r.rule_name, {
          rule_name: r.rule_name,
          label: "",
          would_hush: 0,
          events: 0,
          context_rejected: r.rejected,
        });
      }
    }
    const byRule = [...byRuleMap.values()].sort(
      (a, b) => b.would_hush - a.would_hush || b.context_rejected - a.context_rejected || a.rule_name.localeCompare(b.rule_name),
    );

    const byClient = db
      .prepare(
        `SELECT COALESCE(e.client,'') AS client, ` +
          (withEventSet
            ? "COALESCE((SELECT x.rule_set FROM events x WHERE COALESCE(x.client,'') = COALESCE(e.client,'') " +
              "AND x.shadow = 1 AND x.rule_set IS NOT NULL AND x.rule_set <> '' ORDER BY x.id DESC LIMIT 1), rs.name, 'default') AS rule_set, "
            : "COALESCE(rs.name,'default') AS rule_set, ") +
          "COUNT(*) AS events, COALESCE(SUM(e.hits),0) AS would_hush " +
          "FROM events e LEFT JOIN client_rule_sets crs ON crs.client = e.client " +
          "LEFT JOIN rule_sets rs ON rs.id = crs.rule_set_id " +
          "WHERE e.ts >= datetime('now', ?) AND e.shadow = 1 " +
          "GROUP BY COALESCE(e.client,'') ORDER BY would_hush DESC, events DESC, client ASC LIMIT ?",
      )
      .all(window, MAX_CLIENTS);

    return {
      window_hours: hours,
      events: totals.events,
      hushed: totals.hushed,
      would_hush: totals.would_hush,
      by_rule: byRule,
      by_client: byClient,
      context_rejected: rejRows,
      top_rules: hitRows.slice(0, 10),
    };
  });
}
