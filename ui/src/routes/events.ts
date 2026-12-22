import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { badRequest, pageOf, readFlag, readInstant, readPaging, readString, readTime, SqlWhere } from "../http.js";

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
  mode: string;
  route_id: string | null;
  rule_set: string | null;
  shadow: boolean;
  hit_rules?: HitRule[];
}

export interface HitRule {
  rule_name: string;
  label: string;
  hits: number;
}

// The classes of the `status` filter; it takes one or more, comma-separated. `rejected` covers requests the
// handler refused, not upstream answers; `unreachable` is an upstream that could not be reached or timed out.
const STATUS_FILTERS = new Map<string, string>([
  ["ok", "status BETWEEN 200 AND 299"],
  ["4xx", "status BETWEEN 400 AND 499"],
  ["5xx", "status BETWEEN 500 AND 599"],
  ["rejected", "error IN ('rejected', 'not_implemented')"],
  ["unreachable", "error IN ('upstream_unreachable', 'upstream_timeout')"],
]);

const SEARCH_COLUMNS = ["client", "model", "upstream", "error"];
const SEARCH_MAX = 100;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const MAX_BUCKETS = 1000;

// Histogram classes, one per status row in the chart. Each event falls in exactly one: rejected first, then
// unreachable, then the HTTP status. Events with another status (for example 3xx) are not counted.
const HISTOGRAM_CLASS_SQL =
  "CASE WHEN error IN ('rejected', 'not_implemented') THEN 'rejected' " +
  "WHEN error IN ('upstream_unreachable', 'upstream_timeout') THEN 'unreachable' " +
  "WHEN status BETWEEN 400 AND 499 THEN 'client_error' " +
  "WHEN status BETWEEN 500 AND 599 THEN 'server_error' " +
  "WHEN status BETWEEN 200 AND 299 THEN 'ok' ELSE NULL END";
const HISTOGRAM_CLASSES = ["ok", "client_error", "server_error", "rejected", "unreachable"] as const;
type HistogramClass = (typeof HISTOGRAM_CLASSES)[number];

// SQLite strftime formats that cut `ts` to the start of its bucket (UTC).
const BUCKET_FORMAT = { hour: "%Y-%m-%d %H:00:00", day: "%Y-%m-%d 00:00:00" } as const;
const BUCKET_MS = { hour: HOUR_MS, day: DAY_MS } as const;

// The stored UTC text for a time in milliseconds ("YYYY-MM-DD HH:MM:SS").
const sqlTime = (ms: number): string => new Date(ms).toISOString().slice(0, 19).replace("T", " ");

// Escapes the LIKE wildcards and the escape character, so the search text matches literally.
export function likeEscape(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

// The filters shared by the event list and the histogram: client, model, session, upstream, status, errors and
// the text search. Paging and the time range are added by each route. Values are bound parameters.
function eventFilters(query: unknown, hasErrorDetail: boolean, hasShadow: boolean): SqlWhere {
  const where = new SqlWhere();
  const client = readString(query, "client");
  if (client !== undefined) where.add("client = ?", client);
  const model = readString(query, "model");
  if (model !== undefined) where.add("model = ?", model);
  const session = readString(query, "session");
  if (session !== undefined) where.add("session_id = ?", session);
  const upstream = readString(query, "upstream");
  if (upstream !== undefined) where.add("upstream = ?", upstream);
  const status = readString(query, "status", 80);
  if (status !== undefined) {
    const clauses = status.split(",").map((name) => {
      const clause = STATUS_FILTERS.get(name);
      if (clause === undefined) {
        throw badRequest("status must be one or more of ok, 4xx, 5xx, rejected, unreachable (comma-separated)");
      }
      return clause;
    });
    where.add(`(${clauses.join(" OR ")})`);
  }
  if (readFlag(query, "errors")) where.add("error IS NOT NULL");
  const shadowParam = readString(query, "shadow", 1);
  if (shadowParam !== undefined) {
    if (shadowParam !== "0" && shadowParam !== "1") {
      throw badRequest("shadow must be 0 or 1");
    }
    if (hasShadow) where.add("shadow = ?", Number(shadowParam));
    else if (shadowParam === "1") where.add("1 = 0");
  }
  const q = readString(query, "q", SEARCH_MAX);
  if (q !== undefined) {
    // error_detail is missing on databases from an older proxy; the search then covers the other columns.
    const columns = hasErrorDetail ? [...SEARCH_COLUMNS, "error_detail"] : SEARCH_COLUMNS;
    const pattern = `%${likeEscape(q)}%`;
    where.add(
      `(${columns.map((c) => `${c} LIKE ? ESCAPE '\\'`).join(" OR ")})`,
      ...columns.map(() => pattern),
    );
  }
  return where;
}

// Recent events (live listener metadata) with optional filters, plus the values for the filter menus.
export function registerEvents(app: FastifyInstance, db: DatabaseSync): void {
  // Databases migrated by an older proxy have no error_detail column; read it as NULL then.
  // Checked once here, when the app is built.
  const hasErrorDetail = (db.prepare("PRAGMA table_info(events)").all() as { name: string }[]).some(
    (c) => c.name === "error_detail",
  );
  // The same for mode, route_id and rule_set: an old file reads as llm, NULL, NULL.
  const columnNames = (db.prepare("PRAGMA table_info(events)").all() as { name: string }[]).map((c) => c.name);
  const hasShadow = columnNames.includes("shadow");
  const optional = (name: string, fallback: string): string =>
    columnNames.includes(name) ? name : `${fallback} AS ${name}`;
  const cols =
    "id, session_id, ts, client, model, hits, status, duration_ms, upstream, error, " +
    `${optional("error_detail", "NULL")}, ${optional("mode", "'llm'")}, ${optional("route_id", "NULL")}, ${optional("rule_set", "NULL")}, ${optional("shadow", "0")}`;
  // One query per page: the rule hits of every event id in the JSON array.
  const hitRules = db.prepare(
    "SELECT event_id, rule_name, label, hits FROM event_rules WHERE event_id IN (SELECT value FROM json_each(?)) " +
      "ORDER BY event_id, hits DESC, rule_name",
  );

  app.get("/api/events", async (req) => {
    const q = req.query;
    const { limit, before } = readPaging(q);
    const where = eventFilters(q, hasErrorDetail, hasShadow);
    const since = readTime(q, "since");
    if (since !== undefined) where.add("ts >= ?", since);
    // `until` is exclusive: an event at exactly that second is not included.
    const until = readTime(q, "until");
    if (until !== undefined) where.add("ts < ?", until);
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
    for (const row of page.items) {
      row.shadow = Number(row.shadow) !== 0;
      row.hit_rules = byEvent.get(row.id) ?? [];
    }
    return page;
  });

  // Event counts per bucket by status class over a time range, with empty buckets filled with zeros.
  // The range is [since, until): by default the last 24 hours up to now.
  app.get("/api/events/histogram", async (req) => {
    const q = req.query;
    const until = readInstant(q, "until") ?? Date.now();
    const since = readInstant(q, "since") ?? until - DAY_MS;
    const bucketName = readString(q, "bucket", 4);
    if (bucketName !== undefined && bucketName !== "hour" && bucketName !== "day") {
      throw badRequest("bucket must be hour or day");
    }
    const bucket = (bucketName ?? (until - since <= 48 * HOUR_MS ? "hour" : "day")) as keyof typeof BUCKET_MS;
    const size = BUCKET_MS[bucket];

    // Bucket starts from the one holding `since` up to `until`, aligned to UTC hours or days.
    const starts: number[] = [];
    if (until > since) {
      const first = Math.floor(since / size) * size;
      const count = Math.ceil((until - first) / size);
      if (count > MAX_BUCKETS) {
        throw badRequest(`the range has more than ${MAX_BUCKETS} buckets; use a larger bucket or a shorter range`);
      }
      for (let i = 0; i < count; i++) starts.push(first + i * size);
    }

    const counts = new Map<string, Record<HistogramClass, number>>();
    if (starts.length > 0) {
      const where = eventFilters(q, hasErrorDetail, hasShadow);
      where.add("ts >= ?", sqlTime(since));
      where.add("ts < ?", sqlTime(until));
      const rows = db
        .prepare(
          `SELECT strftime('${BUCKET_FORMAT[bucket]}', ts) AS bucket, ${HISTOGRAM_CLASS_SQL} AS cls, COUNT(*) AS n ` +
            `FROM events${where.sql} GROUP BY bucket, cls`,
        )
        .all(...where.params) as unknown as { bucket: string; cls: string | null; n: number }[];
      for (const row of rows) {
        if (!(HISTOGRAM_CLASSES as readonly string[]).includes(row.cls ?? "")) continue;
        const entry = counts.get(row.bucket) ?? { ok: 0, client_error: 0, server_error: 0, rejected: 0, unreachable: 0 };
        entry[row.cls as HistogramClass] = row.n;
        counts.set(row.bucket, entry);
      }
    }

    const buckets = starts.map((start) => {
      // Starts are aligned to the hour or the day, so they read the same as the strftime key of their rows.
      const entry = counts.get(sqlTime(start));
      return {
        start: new Date(start).toISOString(),
        ok: entry?.ok ?? 0,
        client_error: entry?.client_error ?? 0,
        server_error: entry?.server_error ?? 0,
        rejected: entry?.rejected ?? 0,
        unreachable: entry?.unreachable ?? 0,
      };
    });
    return { bucket, buckets };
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
