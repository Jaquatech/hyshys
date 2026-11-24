// Event log calls for the Log page and the Dashboard links: GET /api/events with its filters.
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
  hit_rules: HitRule[];
}

// Query for GET /api/events. `status` is one of the classes the API knows; `errors` keeps only failed rows.
export interface LogQuery {
  client?: string;
  model?: string;
  upstream?: string;
  status?: string;
  errors?: boolean;
}

export interface LogListParams extends LogQuery {
  limit?: number;
  before?: number;
}

function eventsPath(params: LogListParams): string {
  const query = new URLSearchParams();
  if (params.limit !== undefined) query.set("limit", String(params.limit));
  if (params.before !== undefined) query.set("before", String(params.before));
  if (params.client) query.set("client", params.client);
  if (params.model) query.set("model", params.model);
  if (params.upstream) query.set("upstream", params.upstream);
  if (params.status) query.set("status", params.status);
  if (params.errors) query.set("errors", "1");
  const qs = query.toString();
  return qs === "" ? "/events" : `/events?${qs}`;
}

export const listLogEvents = (params: LogListParams = {}) =>
  api<Page<LogEvent>>("GET", eventsPath(params));
