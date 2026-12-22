// Pure helpers for the Log page and the Dashboard's failed requests: URL state, the API query, labels, status
// colours, status groups and the merge of live pages into the loaded rows.
import type { LogEvent, LogQuery } from "@/lib/api-log";
import { DEFAULT_RANGE, logRangeKey, logRangeToParams, type LogRange, parseLogRange } from "@/lib/log-range";
import type { Page } from "@/lib/types";

export type StatusClass = "ok" | "4xx" | "5xx" | "rejected" | "unreachable";

// The status chips, in display order.
export const STATUS_OPTIONS: { value: StatusClass; label: string }[] = [
  { value: "ok", label: "Answered" },
  { value: "4xx", label: "4xx" },
  { value: "5xx", label: "5xx" },
  { value: "rejected", label: "Refused by HysHys" },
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

// "Refused by HysHys" is a muted violet (#8E88B5), a colour the design spec sets outside the tokens. Tailwind needs
// whole class names, so the hex is written out in the classes below and in RESULT_SERIES.
export const TONE_CLASS: Record<StatusTone, string> = {
  ok: "text-safe",
  warn: "text-warning",
  down: "text-raw",
  rejected: "text-[#8E88B5]",
  neutral: "text-text-3",
};

// The dot in front of a result: the same colours as the text and the histogram.
export const TONE_DOT_CLASS: Record<StatusTone, string> = {
  ok: "bg-safe",
  warn: "bg-warning",
  down: "bg-raw",
  rejected: "bg-[#8E88B5]",
  neutral: "bg-text-3",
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
  "5xx": "Provider failed (5xx)",
  unreachable: "Upstream unreachable",
  "4xx": "Provider refused (4xx)",
  rejected: "Refused by HysHys",
  ok: "Answered",
  other: "Other",
};

// The short result word of a row, shown next to its HTTP status: "429 Provider refused".
const RESULT_WORD: Record<StatusGroup, string> = {
  "5xx": "Provider failed",
  unreachable: "Upstream unreachable",
  "4xx": "Provider refused",
  rejected: "Refused by HysHys",
  ok: "Answered",
  other: "No result",
};

export function resultWord(e: { error: string | null; status: number | null }): string {
  return RESULT_WORD[statusGroup(e)];
}

// The Result column: the HTTP status when there is one, then the word.
export function resultText(e: { error: string | null; status: number | null }): string {
  return e.status === null ? resultWord(e) : `${e.status} ${resultWord(e)}`;
}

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
export function groupRows<T extends LogEvent>(rows: T[]): { group: StatusGroup; rows: T[] }[] {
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

// Fields the events API may add later (mode of the request, rule set of the client). Until it does they are absent
// and the page shows what it can: every logged request is an AI (llm) request today.
export type TrafficEvent = LogEvent & {
  mode?: string | null;
  route_id?: string | null; // relay events: the route
  rule_set?: string | null;
  shadow?: boolean;
};

// "AI" for llm, "Relay" for relay. A row without a mode is an llm row (the proxy writes llm for all chat events).
export function modeBadge(e: { mode?: string | null }): "AI" | "Relay" {
  return e.mode === "relay" ? "Relay" : "AI";
}

// What the badge means, in words (side panel).
export function modeText(e: { mode?: string | null }): string {
  return modeBadge(e) === "Relay" ? "Relay (pass-through)" : "AI model (anonymize and restore)";
}

// The hushed values of one request as placeholders, numbered per label: two EMAIL hits and one IBAN hit give
// <EMAIL_1>, <EMAIL_2>, <IBAN_1>. Only labels and counts are known here, never the values.
export function hushedTokens(rules: { label: string; hits: number }[]): string[] {
  const counts = new Map<string, number>();
  for (const rule of rules) counts.set(rule.label, (counts.get(rule.label) ?? 0) + rule.hits);
  const tokens: string[] = [];
  for (const [label, hits] of counts) {
    for (let n = 1; n <= hits; n++) tokens.push(`<${label}_${n}>`);
  }
  return tokens;
}

export type SeriesKey = "ok" | "client_error" | "server_error" | "rejected" | "unreachable";

// The histogram series, bottom to top and in legend order: safe, warn, raw, #8E88B5 and a deeper raw. Whole class
// names, because Tailwind cannot read built ones.
export const RESULT_SERIES: { key: SeriesKey; label: string; fill: string; swatch: string }[] = [
  { key: "ok", label: "Answered", fill: "fill-safe", swatch: "bg-safe" },
  { key: "client_error", label: "Provider refused (4xx)", fill: "fill-warning", swatch: "bg-warning" },
  { key: "server_error", label: "Provider failed (5xx)", fill: "fill-raw", swatch: "bg-raw" },
  { key: "rejected", label: "Refused by HysHys", fill: "fill-[#8E88B5]", swatch: "bg-[#8E88B5]" },
  {
    key: "unreachable",
    label: "Upstream unreachable",
    fill: "fill-[color-mix(in_srgb,var(--raw)_60%,black)]",
    swatch: "bg-[color-mix(in_srgb,var(--raw)_60%,black)]",
  },
];

// How long dry runs are kept, for the Inspector banner. The `system` block of /api/version (ui06) is expected to
// carry `debug_retention_hours`; until it does, or when it is not a positive number, the answer is 24.
export const DEFAULT_RETENTION_HOURS = 24;

export function debugRetentionHours(version: unknown): number {
  const system = (version as { system?: { debug_retention_hours?: unknown } } | null)?.system;
  const hours = system?.debug_retention_hours;
  return typeof hours === "number" && Number.isFinite(hours) && hours > 0 ? hours : DEFAULT_RETENTION_HOURS;
}

// "24 hours", "1 hour", "3 days" (whole days from 48 hours).
export function retentionText(hours: number): string {
  if (hours >= 48 && hours % 24 === 0) return `${hours / 24} days`;
  return `${hours} ${hours === 1 ? "hour" : "hours"}`;
}

export interface TrafficErrorExplanation {
  summary: string;
  checks: string[];
  link?: { to: string; label: string };
}

// Plain-language explanation and troubleshooting steps for failed Traffic rows.
export function explainTrafficError(
  row: Pick<TrafficEvent, "error" | "error_detail" | "status" | "mode" | "upstream">,
): TrafficErrorExplanation | null {
  if (!row.error && (row.status === null || row.status < 400)) return null;
  const detail = (row.error_detail ?? "").toLowerCase();
  const isRelay = row.mode === "relay";

  if (row.error === "rejected") {
    if (detail.includes("api key required") || row.status === 401) {
      return {
        summary: isRelay
          ? "HysHys refused the Relay request because no valid client API key was provided."
          : "HysHys refused the request because \"Require API key\" is enabled and no valid client key matched.",
        checks: [
          "Verify the client sends Authorization: Bearer <key> or x-api-key matching an active key.",
          "Check whether the key was rotated, disabled, or assigned to the wrong client.",
        ],
        link: { to: "/clients", label: "Open Clients" },
      };
    }
    if (detail.includes("queue full") || detail.includes("queue timeout")) {
      return {
        summary: "The local upstream concurrency queue was full or timed out. HysHys failed closed with 503 instead of overflowing to cloud.",
        checks: [
          "Increase Max concurrent, Max queue, or Queue timeout on the upstream if the hardware can handle more load.",
          "Check whether the local model server (e.g. Ollama) is stalled or loading a large model.",
        ],
        link: { to: "/model-routing", label: "Open Model routing" },
      };
    }
    if (detail.includes("rule build error")) {
      return {
        summary: "One or more rules failed to compile, so HysHys refused the request rather than sending unmasked data.",
        checks: [
          "Open Rules and inspect any invalid regex or pack rule errors.",
          "Fix or disable the broken rule, then retry.",
        ],
        link: { to: "/rules", label: "Open Rules" },
      };
    }
    if (detail.includes("disabled") || detail.includes("key")) {
      return {
        summary: "The selected upstream or route is disabled, or its encrypted API key could not be decrypted.",
        checks: [
          "Ensure the upstream is enabled and HYSHYS_MASTER_KEY matches the key used to encrypt saved credentials.",
          "Re-save the API key in Model routing if the master key changed.",
        ],
        link: { to: "/model-routing", label: "Open Model routing" },
      };
    }
    if (isRelay && row.status === 404) {
      return {
        summary: "No enabled Relay route matched the request path.",
        checks: [
          "Confirm the Relay route ID matches /relay/<route-id> and that the route is enabled.",
        ],
        link: { to: "/relay", label: "Open Relay routes" },
      };
    }
    if (isRelay && row.status === 405) {
      return {
        summary: "The HTTP method is not allowed on this Relay route.",
        checks: ["Enable the required method (e.g. POST) in Relay routes."],
        link: { to: "/relay", label: "Open Relay routes" },
      };
    }
    if (row.status === 413) {
      return {
        summary: "The request body exceeded the route or proxy size limit.",
        checks: ["Reduce the payload size or increase Max body KB on the Relay route."],
        link: isRelay ? { to: "/relay", label: "Open Relay routes" } : undefined,
      };
    }
    if (row.status === 415 || row.status === 422) {
      return {
        summary: "HysHys could not parse the request body (unsupported content type or malformed JSON).",
        checks: ["Send valid UTF-8 JSON with Content-Type: application/json."],
      };
    }
    return {
      summary: "HysHys refused this request before forwarding it upstream.",
      checks: [
        "Inspect the error detail above for the exact reason.",
        isRelay ? "Verify the Relay route configuration and client key." : "Verify the client key, rule set, and upstream configuration.",
      ],
      link: isRelay ? { to: "/relay", label: "Open Relay routes" } : { to: "/clients", label: "Open Clients" },
    };
  }

  if (row.error === "upstream_unreachable") {
    return {
      summary: `HysHys could not connect to ${row.upstream ?? "the upstream server"}.`,
      checks: [
        "Verify the upstream URL, port, and that the service is running.",
        "From Docker on Windows/macOS, use http://host.docker.internal:<port> instead of 127.0.0.1.",
      ],
      link: isRelay ? { to: "/relay", label: "Open Relay routes" } : { to: "/model-routing", label: "Open Model routing" },
    };
  }

  if (row.error === "upstream_timeout") {
    return {
      summary: `${row.upstream ?? "The upstream server"} did not reply before the timeout elapsed.`,
      checks: [
        "Check upstream latency, CPU/GPU load, or whether a large model is still loading.",
        isRelay ? "Increase the Relay route timeout if the target legitimately takes longer." : "Increase the upstream queue timeout if needed.",
      ],
      link: isRelay ? { to: "/relay", label: "Open Relay routes" } : { to: "/model-routing", label: "Open Model routing" },
    };
  }

  if (row.error === "upstream_4xx" || (row.status !== null && row.status >= 400 && row.status < 500)) {
    if (row.status === 401 || row.status === 403) {
      return {
        summary: `The ${isRelay ? "target API" : "AI provider"} rejected the credentials (HTTP ${row.status}).`,
        checks: [
          isRelay
            ? "Check the target API token sent by the client or Test lab (tokens are not stored by HysHys)."
            : "Verify the API key stored in Model routing or sent by the client.",
          "Confirm the token has permission for this endpoint or model.",
        ],
        link: isRelay ? { to: "/test-lab", label: "Open Test lab" } : { to: "/model-routing", label: "Open Model routing" },
      };
    }
    if (row.status === 400 || row.status === 422) {
      return {
        summary: `HysHys masked and forwarded the request, and the ${isRelay ? "target" : "provider"} rejected its schema or values (HTTP ${row.status}).`,
        checks: [
          isRelay
            ? "If a placeholder like <EMAIL_1> or <PHONE_1> broke strict validation on the target, switch the route's rule set or label mode."
            : "Check the model name, request parameters, and whether placeholders caused a format mismatch.",
          "Open Inspector on a dry run to compare the raw and masked payloads.",
        ],
        link: { to: "/inspector", label: "Open Inspector" },
      };
    }
    if (row.status === 404) {
      return {
        summary: `The ${isRelay ? "target endpoint" : "provider model or path"} returned 404 Not Found.`,
        checks: [
          isRelay
            ? "Verify the target URL path in Relay routes."
            : "Verify the upstream base URL (do not duplicate /v1) and that the requested model exists.",
        ],
        link: isRelay ? { to: "/relay", label: "Open Relay routes" } : { to: "/model-routing", label: "Open Model routing" },
      };
    }
    return {
      summary: `The ${isRelay ? "target" : "provider"} returned HTTP ${row.status}.`,
      checks: ["Check the error detail above and the target service logs."],
    };
  }

  if (row.error === "upstream_5xx" || (row.status !== null && row.status >= 500)) {
    return {
      summary: `${row.upstream ?? "The upstream server"} returned a server error (HTTP ${row.status ?? "5xx"}).`,
      checks: [
        "Check the upstream service health and logs.",
        "Retry after the upstream recovers.",
      ],
    };
  }

  return null;
}
