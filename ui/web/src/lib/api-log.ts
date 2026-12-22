// Event log calls for the Log page and the Dashboard links: GET /api/events and GET /api/events/histogram.
// Shapes follow the admin API contract (v2). Uses the shared api() helper from ./api.
import { api } from "@/lib/api";
import type { EventRecord, Page } from "@/lib/types";

// One rule that hit in an event: names and labels only, never matched text.
export interface HitRule {
  rule_name: string;
  label: string;
  hits: number;
}

// One row of the events table. error is the proxy's code (upstream_5xx, rejected, ...); error_detail is a
// short reason from the proxy, or null.
export interface LogEvent extends EventRecord {
  upstream: string | null;
  error: string | null;
  error_detail: string | null;
  shadow?: boolean;
  hit_rules: HitRule[];
}

// The filters of both calls. `status` is a comma-separated list of the classes the API knows; `errors` keeps only
// failed rows; `q` is the text search; `since` is inclusive and `until` exclusive (ISO times).
export interface LogQuery {
  client?: string;
  model?: string;
  upstream?: string;
  status?: string;
  errors?: boolean;
  q?: string;
  since?: string;
  until?: string;
}

export interface LogListParams extends LogQuery {
  limit?: number;
  before?: number;
}

// One status class per bar segment; counts of the events in the bucket.
export interface HistogramBucket {
  start: string;
  ok: number;
  client_error: number;
  server_error: number;
  rejected: number;
  unreachable: number;
}

export interface Histogram {
  bucket: "hour" | "day";
  buckets: HistogramBucket[];
}

export interface HistogramParams extends LogQuery {
  since: string;
  until: string;
  bucket: "hour" | "day";
}

// The query string for the given values. Undefined, empty and false values are left out; true is sent as 1.
function queryString(values: Record<string, string | number | boolean | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === "" || value === false) continue;
    query.set(key, value === true ? "1" : String(value));
  }
  const qs = query.toString();
  return qs === "" ? "" : `?${qs}`;
}

function eventsPath(params: LogListParams): string {
  return (
    "/events" +
    queryString({
      limit: params.limit,
      before: params.before,
      client: params.client,
      model: params.model,
      upstream: params.upstream,
      status: params.status,
      errors: params.errors,
      q: params.q,
      since: params.since,
      until: params.until,
    })
  );
}

export const listLogEvents = (params: LogListParams = {}) =>
  api<Page<LogEvent>>("GET", eventsPath(params));

export const getLogHistogram = (params: HistogramParams) =>
  api<Histogram>(
    "GET",
    "/events/histogram" +
      queryString({
        since: params.since,
        until: params.until,
        bucket: params.bucket,
        client: params.client,
        model: params.model,
        upstream: params.upstream,
        status: params.status,
        errors: params.errors,
        q: params.q,
      }),
  );
