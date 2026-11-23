// Debug-run API for the Debug page: the list with filters, the filter options and clear-all.
// Shapes follow the admin API contract (v2). Uses the shared api() helper from ./api.
import { api } from "@/lib/api";
import type { Page } from "@/lib/types";

// One stored debug run. original/cleaned/matches are JSON columns, returned parsed (or as the raw string).
// Each match may carry `value`: the original text it replaced (missing on rows stored before that).
export interface DebugRun {
  id: number;
  ts: string;
  client: string | null;
  model: string | null;
  original: unknown;
  cleaned: unknown;
  matches: unknown;
}

// The values offered by the filter selects.
export interface DebugFilterOptions {
  clients: string[];
  models: string[];
  upstreams: string[];
}

// Filters sent to GET /api/debug. since/until are "YYYY-MM-DD HH:MM:SS" in UTC.
export interface DebugRunQuery {
  client?: string;
  model?: string;
  since?: string;
  until?: string;
  matches?: boolean;
  q?: string;
}

export interface DebugRunListParams extends DebugRunQuery {
  limit?: number;
  before?: number;
}

function runsPath(params: DebugRunListParams): string {
  const query = new URLSearchParams();
  if (params.limit !== undefined) query.set("limit", String(params.limit));
  if (params.before !== undefined) query.set("before", String(params.before));
  if (params.client) query.set("client", params.client);
  if (params.model) query.set("model", params.model);
  if (params.since) query.set("since", params.since);
  if (params.until) query.set("until", params.until);
  if (params.matches) query.set("matches", "1");
  if (params.q) query.set("q", params.q);
  const qs = query.toString();
  return qs === "" ? "/debug" : `/debug?${qs}`;
}

export const listDebugRuns = (params: DebugRunListParams = {}) =>
  api<Page<DebugRun>>("GET", runsPath(params));

export const getDebugFilters = () => api<DebugFilterOptions>("GET", "/filters");

export const clearDebugRuns = () => api<{ deleted: number }>("DELETE", "/debug");
