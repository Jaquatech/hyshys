// Pure helpers for the Log page and the Dashboard's failed requests: URL state, the API query, labels, status
// colours, status groups and the merge of live pages into the loaded rows.
import type { LogEvent, LogQuery } from "@/lib/api-log";
import { DEFAULT_RANGE, logRangeKey, logRangeToParams, type LogRange, parseLogRange } from "@/lib/log-range";
import type { Page } from "@/lib/types";

export type StatusClass = "ok" | "4xx" | "5xx" | "rejected" | "unreachable";

// The status chips, in display order.
export const STATUS_OPTIONS: { value: StatusClass; label: string }[] = [
  { value: "ok", label: "OK" },
  { value: "4xx", label: "4xx" },
  { value: "5xx", label: "5xx" },
  { value: "rejected", label: "Rejected" },
  { value: "unreachable", label: "Unreachable" },
];

// The Log page filters. Empty strings and an empty status list mean "all".
export interface LogFilters {
  client: string;
  model: string;
  upstream: string;
  status: StatusClass[];
  errors: boolean;
  q: string;
}

export const DEFAULT_LOG_FILTERS: LogFilters = { client: "", model: "", upstream: "", status: [], errors: false, q: "" };

// The search text is limited to this many characters (the API answers 400 above it).
export const SEARCH_MAX = 100;

// Keeps the known classes, in chip order, without repeats.
function parseStatus(raw: string | null): StatusClass[] {
  const named = (raw ?? "").split(",");
  return STATUS_OPTIONS.map((o) => o.value).filter((value) => named.includes(value));
}

// Reads the filters from the URL query. Unknown status names are ignored.
export function parseLogFilters(params: URLSearchParams): LogFilters {
  return {
    client: params.get("client") ?? "",
    model: params.get("model") ?? "",
    upstream: params.get("upstream") ?? "",
    status: parseStatus(params.get("status")),
    errors: params.get("errors") === "1",
    q: (params.get("q") ?? "").slice(0, SEARCH_MAX),
  };
}

// The URL query for the filters. Default values are left out, so the default view has an empty query.
export function logFiltersToParams(filters: LogFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.client) params.set("client", filters.client);
  if (filters.model) params.set("model", filters.model);
  if (filters.upstream) params.set("upstream", filters.upstream);
  if (filters.status.length > 0) params.set("status", filters.status.join(","));
  if (filters.errors) params.set("errors", "1");
  if (filters.q) params.set("q", filters.q);
  return params;
}

// Stable text for "have the filters changed": the feed restarts when this changes.
export function logFiltersKey(filters: LogFilters): string {
  return logFiltersToParams(filters).toString();
}

export function logFiltersActive(filters: LogFilters): boolean {
  return logFiltersKey(filters) !== "";
}

// The API query for the filters (empty values are left out). The time range is added by the caller.
export function logQuery(filters: LogFilters): LogQuery {
  return {
    client: filters.client || undefined,
    model: filters.model || undefined,
    upstream: filters.upstream || undefined,
    status: filters.status.length > 0 ? filters.status.join(",") : undefined,
    errors: filters.errors || undefined,
    q: filters.q || undefined,
  };
}

// Adds or removes one status chip, keeping the chip order.
export function toggleStatus(current: StatusClass[], value: StatusClass): StatusClass[] {
  const next = current.includes(value) ? current.filter((s) => s !== value) : [...current, value];
  return STATUS_OPTIONS.map((o) => o.value).filter((s) => next.includes(s));
}

// Everything the Log page keeps in its URL: the filters, the time range and the grouping.
export interface LogView {
  filters: LogFilters;
  range: LogRange;
  group: boolean;
}

export function parseLogView(params: URLSearchParams): LogView {
  return {
    filters: parseLogFilters(params),
    range: parseLogRange(params),
    group: params.get("group") === "status",
  };
}

// The URL query of the whole view. The default range and grouping are written too, so a link shows its range.
export function logViewToParams(view: LogView): URLSearchParams {
  const params = logFiltersToParams(view.filters);
  logRangeToParams(view.range).forEach((value, key) => params.set(key, value));
  if (view.group) params.set("group", "status");
  return params;
}

// Stable text for the feed and the chart: a change of filters or range restarts them.
export function logViewKey(filters: LogFilters, range: LogRange): string {
  return `${logFiltersKey(filters)}|${logRangeKey(range)}`;
}

export const DEFAULT_VIEW: LogView = { filters: DEFAULT_LOG_FILTERS, range: DEFAULT_RANGE, group: false };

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

// The error field in full: the label, and the proxy's code only when the label does not already say it
// ("Rejected", not "Rejected (rejected)").
export function errorText(e: { error: string | null; status: number | null }): string {
  if (e.error === null) return "—";
  const label = errorLabel(e);
  return label.toLowerCase().replace(/ /g, "_") === e.error ? label : `${label} (${e.error})`;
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
    ...DEFAULT_LOG_FILTERS,
    client: e.client ?? "",
    model: e.model ?? "",
    status: status === "" ? [] : [status],
    errors: status === "",
  };
}

// The status group of a row, for the grouped list. The same precedence as the chart: rejected, then unreachable,
// then the HTTP status.
export type StatusGroup = "5xx" | "unreachable" | "4xx" | "rejected" | "ok" | "other";

export const GROUP_ORDER: StatusGroup[] = ["5xx", "unreachable", "4xx", "rejected", "ok", "other"];

export const GROUP_LABEL: Record<StatusGroup, string> = {
  "5xx": "Server error (5xx)",
  unreachable: "Unreachable",
  "4xx": "Client error (4xx)",
  rejected: "Rejected",
  ok: "OK (2xx)",
  other: "Other",
};

export function statusGroup(e: { error: string | null; status: number | null }): StatusGroup {
  if (e.error === "rejected" || e.error === "not_implemented") return "rejected";
  if (e.error === "upstream_unreachable" || e.error === "upstream_timeout") return "unreachable";
  if (e.status === null) return "other";
  if (e.status >= 400 && e.status <= 499) return "4xx";
  if (e.status >= 500 && e.status <= 599) return "5xx";
  if (e.status >= 200 && e.status <= 299) return "ok";
  return "other";
}

// The rows in group order, each group keeping the newest-first order of its rows. Empty groups are left out.
export function groupRows(rows: LogEvent[]): { group: StatusGroup; rows: LogEvent[] }[] {
  return GROUP_ORDER.map((group) => ({ group, rows: rows.filter((r) => statusGroup(r) === group) })).filter(
    (section) => section.rows.length > 0,
  );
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
