// Types and calls for the Dashboard page (contract v2). Kept apart from lib/api.ts and lib/types.ts.
import { api } from "@/lib/api";
import type { EventRecord, Page, Stats } from "@/lib/types";

export interface SeriesPoint {
  ts: string; // ISO hour start, UTC
  events: number;
  hits: number;
  errors: number;
}

export interface TopRule {
  rule_name: string;
  label: string;
  hits: number;
  events: number;
}

export interface UpstreamRow {
  upstream: string;
  model: string;
  count: number;
  errors: number;
  avg_ms: number | null;
}

// GET /api/stats?hours=N. The fields of Stats stay; the rest is the window.
export interface DashboardStats extends Stats {
  window_hours: number;
  sessions_active: number;
  events_window: number;
  hits_window: number;
  errors_window: number;
  avg_duration_ms: number | null;
  series: SeriesPoint[];
  top_rules: TopRule[];
  upstreams: UpstreamRow[];
}

export interface DashboardSession {
  id: string;
  client: string | null;
  model: string | null;
  upstream: string | null;
  first_ts: string;
  last_ts: string;
  events: number;
  hits: number;
  errors: number;
  active: boolean;
}

export type ErrorKind = "upstream_unreachable" | "upstream_timeout" | "upstream_4xx" | "upstream_5xx";

export interface DashboardEvent extends EventRecord {
  upstream: string | null;
  error: ErrorKind | null;
}

// GET /api/rules/status. 502 when the proxy is not running.
export interface RuleStatus {
  version: number;
  loaded: number;
  errors: string[];
}

export const getDashboardStats = (hours: number) => api<DashboardStats>("GET", `/stats?hours=${hours}`);

export const listActiveSessions = (limit: number) =>
  api<DashboardSession[]>("GET", `/sessions?active=1&limit=${limit}`);

export const listFailedRequests = (limit: number) =>
  api<Page<DashboardEvent>>("GET", `/events?errors=1&limit=${limit}`).then((page) => page.items);

export const getRuleStatus = () => api<RuleStatus>("GET", "/rules/status");
