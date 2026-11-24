// Pure helpers for the Log page and the Dashboard's failed requests: URL filters, the API query, labels,
// status colours and the merge of live pages into the loaded rows.
import type { LogEvent, LogQuery } from "@/lib/api-log";
import type { Page } from "@/lib/types";

export type StatusClass = "ok" | "4xx" | "5xx" | "rejected";

export const STATUS_OPTIONS: { value: StatusClass; label: string }[] = [
  { value: "ok", label: "OK (2xx)" },
  { value: "4xx", label: "Client error (4xx)" },
  { value: "5xx", label: "Server error (5xx)" },
  { value: "rejected", label: "Rejected" },
];

// The Log page filters. "" means "all" for the text and status fields.
export interface LogFilters {
  client: string;
  model: string;
  upstream: string;
  status: StatusClass | "";
  errors: boolean;
}

export const DEFAULT_LOG_FILTERS: LogFilters = { client: "", model: "", upstream: "", status: "", errors: false };

// Reads the filters from the URL query. An unknown status is ignored.
export function parseLogFilters(params: URLSearchParams): LogFilters {
  const status = params.get("status");
  return {
    client: params.get("client") ?? "",
    model: params.get("model") ?? "",
    upstream: params.get("upstream") ?? "",
    status: STATUS_OPTIONS.some((o) => o.value === status) ? (status as StatusClass) : "",
    errors: params.get("errors") === "1",
  };
}

// The URL query for the filters. Default values are left out, so the default view has an empty query.
export function logFiltersToParams(filters: LogFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.client) params.set("client", filters.client);
  if (filters.model) params.set("model", filters.model);
  if (filters.upstream) params.set("upstream", filters.upstream);
  if (filters.status) params.set("status", filters.status);
  if (filters.errors) params.set("errors", "1");
  return params;
}

// Stable text for "have the filters changed": the feed restarts when this changes.
export function logFiltersKey(filters: LogFilters): string {
  return logFiltersToParams(filters).toString();
}

export function logFiltersActive(filters: LogFilters): boolean {
  return logFiltersKey(filters) !== "";
}

// The API query for the filters (empty values are left out).
export function logQuery(filters: LogFilters): LogQuery {
  return {
    client: filters.client || undefined,
    model: filters.model || undefined,
    upstream: filters.upstream || undefined,
    status: filters.status || undefined,
    errors: filters.errors || undefined,
  };
}

// The error in words. A status code when the proxy did not name the failure.
export function errorLabel(e: { error: string | null; status: number | null }): string {
  switch (e.error) {
    case "upstream_unreachable":
      return "Unreachable";
    case "upstream_timeout":
      return "Timeout";
    case "upstream_4xx":
      return "Upstream 4xx";
    case "upstream_5xx":
      return "Upstream 5xx";
    case "rejected":
      return "Rejected";
    case "not_implemented":
      return "Not implemented";
    default:
      return e.status === null ? "Failed" : `Status ${e.status}`;
  }
}

// The status cell: the HTTP status, or the failure in words when there is none.
export function statusLabel(e: { error: string | null; status: number | null }): string {
  return e.status === null ? errorLabel(e) : String(e.status);
}

export type StatusTone = "ok" | "warn" | "down" | "rejected" | "neutral";

// 2xx green, 4xx amber, 5xx and unreachable red, rejected (refused before upstream) grey-red.
export function statusTone(e: { error: string | null; status: number | null }): StatusTone {
  if (e.error === "rejected" || e.error === "not_implemented") return "rejected";
  if (e.status === null) return e.error === null ? "neutral" : "down";
  if (e.status >= 200 && e.status <= 299) return "ok";
  if (e.status >= 400 && e.status <= 499) return "warn";
  if (e.status >= 500 && e.status <= 599) return "down";
  return "neutral";
}

export const TONE_CLASS: Record<StatusTone, string> = {
  ok: "text-primary",
  warn: "text-warning",
  down: "text-destructive",
  rejected: "text-destructive/60",
  neutral: "text-muted-foreground",
};

// The class a failed request belongs to in the status filter, or "" when it has none (no HTTP status).
export function failureStatusClass(e: { error: string | null; status: number | null }): StatusClass | "" {
  if (e.error === "rejected" || e.error === "not_implemented") return "rejected";
  if (e.status === null) return "";
  if (e.status >= 400 && e.status <= 499) return "4xx";
  if (e.status >= 500 && e.status <= 599) return "5xx";
  return "";
}

// The Log page filters that show one failed request's kind: its status class (or only errors when it has none),
// and its client and model.
export function failureFilters(e: {
  client: string | null;
  model: string | null;
  error: string | null;
  status: number | null;
}): LogFilters {
  const status = failureStatusClass(e);
  return {
    client: e.client ?? "",
    model: e.model ?? "",
    upstream: "",
    status,
    errors: status === "",
  };
}

// Text cut to `max` characters, with an ellipsis when it was longer.
export function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

// True when a newer page cannot be joined to the loaded rows: it is full and does not reach back to the newest
// loaded row, so rows in between were not seen. The feed then starts over from the page.
export function startsOver(existing: LogEvent[], page: Page<LogEvent>): boolean {
  const oldest = page.items[page.items.length - 1]?.id;
  return existing.length > 0 && page.next_before !== null && oldest !== undefined && oldest > existing[0].id;
}

// Puts the rows newer than the loaded ones on top (rows are newest first). Ids already loaded are not added again.
export function mergeNewest(existing: LogEvent[], page: Page<LogEvent>): LogEvent[] {
  if (startsOver(existing, page)) return page.items;
  const newest = existing[0]?.id ?? 0;
  return [...page.items.filter((e) => e.id > newest), ...existing];
}

// Adds older rows after the loaded ones, skipping any id already listed.
export function appendOlder(existing: LogEvent[], items: LogEvent[]): LogEvent[] {
  const seen = new Set(existing.map((e) => e.id));
  return [...existing, ...items.filter((e) => !seen.has(e.id))];
}
