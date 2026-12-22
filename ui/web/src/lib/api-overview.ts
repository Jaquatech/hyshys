// Types and call for the Overview page: GET /api/stats?hours=N with the Overview blocks. Kept apart from
// api-dashboard.ts, which the older dashboard cards still use.
import { api } from "@/lib/api";
import type { DashboardStats } from "@/lib/api-dashboard";

export interface ClientStat {
  client: string; // "" when the events carry no client name
  requests: number;
  hits: number;
  errors: number;
  rule_set: string; // "default" when unassigned
  // An active database key exists. false does not mean "header only": keys from HYSHYS_CLIENT_KEYS are not visible.
  has_key: boolean;
}

export interface UpstreamStat {
  upstream: string; // host, "" when unknown
  model: string;
  requests: number;
}

export interface LabelStat {
  label: string;
  hits: number;
}

export interface ShadowClientStat {
  client: string;
  shadow_requests: number;
  would_hush: number;
}

export interface ShadowSummary {
  window_hours: number;
  events: number;
  hushed: number;
  would_hush: number;
  by_rule: { rule_name: string; label: string; would_hush: number; events: number; context_rejected: number }[];
  by_client: { client: string; rule_set: string; events: number; would_hush: number }[];
  context_rejected: { rule_name: string; rejected: number; events: number }[];
  top_rules: { rule_name: string; label: string; would_hush: number; events: number }[];
}

// Totals of the window before the one asked for (same length, directly before it).
export interface PreviousTotals {
  events: number;
  hits: number;
  errors: number;
  avg_duration_ms: number | null;
}

export interface OverviewStats extends DashboardStats {
  by_client: ClientStat[];
  by_upstream: UpstreamStat[];
  by_label: LabelStat[];
  shadow_events_window?: number;
  would_hush_total?: number;
  would_hush_window?: number;
  would_hush_by_label?: LabelStat[];
  would_hush_by_client?: ShadowClientStat[];
  previous: PreviousTotals;
  // Rule build errors reported by the proxy; 0 when it does not answer.
  rule_errors: number;
  // Time HysHys itself added per request (p50, ms). Not provided yet: the UI hides the cell while it is missing.
  proxy_ms_p50?: number | null;
}

// An older or partial answer may lack the Overview blocks: give each one a safe default so the page never crashes.
export function withOverviewDefaults(raw: Partial<OverviewStats> & DashboardStats): OverviewStats {
  return {
    ...raw,
    series: raw.series ?? [],
    by_client: raw.by_client ?? [],
    by_upstream: raw.by_upstream ?? [],
    by_label: raw.by_label ?? [],
    shadow_events_window: raw.shadow_events_window ?? 0,
    would_hush_total: raw.would_hush_total ?? 0,
    would_hush_window: raw.would_hush_window ?? 0,
    would_hush_by_label: raw.would_hush_by_label ?? [],
    would_hush_by_client: raw.would_hush_by_client ?? [],
    previous: {
      events: raw.previous?.events ?? 0,
      hits: raw.previous?.hits ?? 0,
      errors: raw.previous?.errors ?? 0,
      avg_duration_ms: raw.previous?.avg_duration_ms ?? null,
    },
    rule_errors: raw.rule_errors ?? 0,
  };
}

export const getOverviewStats = (hours: number) =>
  api<OverviewStats>("GET", `/stats?hours=${hours}`).then(withOverviewDefaults);

export const getShadowSummary = (hours = 24) =>
  api<ShadowSummary>("GET", `/shadow/summary?hours=${hours}`);
