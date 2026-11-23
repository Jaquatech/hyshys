// Pure helpers for the Debug page filters: the URL state, the API query and the UTC time window.
import type { DebugRunQuery } from "@/lib/api-debug";

export type RangePreset = "hour" | "day" | "week" | "custom";

export interface DebugFilters {
  client: string; // "" = all
  model: string; // "" = all
  range: RangePreset;
  from: string; // datetime-local value, used by "custom"
  to: string; // datetime-local value, used by "custom"
  onlyMatches: boolean;
  q: string;
}

export const SEARCH_MAX_LENGTH = 100;

export const DEFAULT_FILTERS: DebugFilters = {
  client: "",
  model: "",
  range: "day",
  from: "",
  to: "",
  onlyMatches: false,
  q: "",
};

export const RANGE_OPTIONS: { value: RangePreset; label: string }[] = [
  { value: "hour", label: "Last hour" },
  { value: "day", label: "Last 24 hours" },
  { value: "week", label: "Last 7 days" },
  { value: "custom", label: "Custom" },
];

const RANGE_MS: Record<Exclude<RangePreset, "custom">, number> = {
  hour: 60 * 60 * 1000,
  day: 24 * 60 * 60 * 1000,
  week: 7 * 24 * 60 * 60 * 1000,
};

function isRange(value: string | null): value is RangePreset {
  return value === "hour" || value === "day" || value === "week" || value === "custom";
}

// Reads the filters from the URL query. Unknown range values fall back to the default.
export function parseDebugFilters(params: URLSearchParams): DebugFilters {
  const range = params.get("range");
  return {
    client: params.get("client") ?? "",
    model: params.get("model") ?? "",
    range: isRange(range) ? range : DEFAULT_FILTERS.range,
    from: params.get("from") ?? "",
    to: params.get("to") ?? "",
    onlyMatches: params.get("matches") === "1",
    q: (params.get("q") ?? "").slice(0, SEARCH_MAX_LENGTH),
  };
}

// The URL query for the filters. Default values are left out, so the default view has an empty query.
export function debugFiltersToParams(filters: DebugFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.client) params.set("client", filters.client);
  if (filters.model) params.set("model", filters.model);
  if (filters.range !== DEFAULT_FILTERS.range) params.set("range", filters.range);
  if (filters.range === "custom") {
    if (filters.from) params.set("from", filters.from);
    if (filters.to) params.set("to", filters.to);
  }
  if (filters.onlyMatches) params.set("matches", "1");
  if (filters.q) params.set("q", filters.q.slice(0, SEARCH_MAX_LENGTH));
  return params;
}

// Stable text for "has the filter changed": the feed restarts when this changes.
export function debugFiltersKey(filters: DebugFilters): string {
  return debugFiltersToParams(filters).toString();
}

export function filtersActive(filters: DebugFilters): boolean {
  return debugFiltersKey(filters) !== "";
}

// "YYYY-MM-DD HH:MM:SS" in UTC, the form SQLite stores and the API accepts.
export function sqliteUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19).replace("T", " ");
}

// A datetime-local value (read as local time) as UTC text; undefined when it is empty or not a date.
export function localInputToUtc(value: string): string | undefined {
  if (value === "") return undefined;
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? undefined : sqliteUtc(ms);
}

// The API filters for the given state. Relative ranges are computed from `now`, so each refresh slides the window.
export function debugRunQuery(filters: DebugFilters, now: number): DebugRunQuery {
  const query: DebugRunQuery = {};
  if (filters.client) query.client = filters.client;
  if (filters.model) query.model = filters.model;
  if (filters.range === "custom") {
    const since = localInputToUtc(filters.from);
    const until = localInputToUtc(filters.to);
    if (since) query.since = since;
    if (until) query.until = until;
  } else {
    query.since = sqliteUtc(now - RANGE_MS[filters.range]);
  }
  if (filters.onlyMatches) query.matches = true;
  if (filters.q) query.q = filters.q;
  return query;
}
