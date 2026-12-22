// Pure helpers for the Overview page: flow map nodes and rate, ribbon deltas, the attention list and the chart series.
import type { SeriesPoint } from "@/lib/api-dashboard";
import type { ClientStat, OverviewStats, UpstreamStat } from "@/lib/api-overview";
import type { VersionInfo } from "@/lib/api-docs";
import { DEFAULT_LOG_FILTERS, logFiltersToParams } from "@/lib/log";
import { versionsDiffer } from "@/lib/use-version";
import type { TimeWindow } from "@/lib/use-window";

// ---- Flow map ----

export const MAX_FLOW_CLIENTS = 6;
export const MAX_FLOW_UPSTREAMS = 4;
export const MAX_DOTS_PER_SECOND = 3;

export interface FlowNode {
  key: string;
  name: string;
  // Second line: request count, plus the model for an upstream.
  sub: string;
  requests: number;
  // True for the node that stands for all clients or upstreams that did not fit.
  others: boolean;
}

export const countLabel = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

// At most `max` nodes: the busiest ones, and when more exist, the rest as one "others" node (so max - 1 + 1).
function limit(nodes: FlowNode[], max: number, noun: string): FlowNode[] {
  if (nodes.length <= max) return nodes;
  const shown = nodes.slice(0, max - 1);
  const rest = nodes.slice(max - 1);
  const requests = rest.reduce((sum, n) => sum + n.requests, 0);
  return [
    ...shown,
    {
      key: "others",
      name: `${rest.length} other ${noun}`,
      sub: countLabel(requests, "request"),
      requests,
      others: true,
    },
  ];
}

export function clientNodes(rows: readonly ClientStat[]): FlowNode[] {
  const nodes = rows.map((r) => ({
    key: `client:${r.client}`,
    name: r.client || "unknown client",
    sub: countLabel(r.requests, "request"),
    requests: r.requests,
    others: false,
  }));
  return limit(nodes, MAX_FLOW_CLIENTS, "clients");
}

// Rows come per upstream and model; a node is one upstream host and names its busiest model.
export function upstreamNodes(rows: readonly UpstreamStat[]): FlowNode[] {
  const byHost = new Map<string, { requests: number; model: string; top: number }>();
  for (const r of rows) {
    const entry = byHost.get(r.upstream) ?? { requests: 0, model: "", top: -1 };
    entry.requests += r.requests;
    if (r.requests > entry.top) {
      entry.top = r.requests;
      entry.model = r.model;
    }
    byHost.set(r.upstream, entry);
  }
  const nodes = [...byHost.entries()]
    .sort((a, b) => b[1].requests - a[1].requests || a[0].localeCompare(b[0]))
    .map(([host, e]) => ({
      key: `upstream:${host}`,
      name: host || "unknown upstream",
      sub: e.model ? `${e.model} · ${e.requests.toLocaleString("en-US")}` : countLabel(e.requests, "request"),
      requests: e.requests,
      others: false,
    }));
  return limit(nodes, MAX_FLOW_UPSTREAMS, "upstreams");
}

// Dots per second for the animation: proportional to requests per minute, scaled, never above 3 a second.
// No traffic, no dots.
export function dotsPerSecond(requests: number, hours: number): number {
  if (requests <= 0 || hours <= 0) return 0;
  const perMinute = requests / (hours * 60);
  return Math.min(MAX_DOTS_PER_SECOND, perMinute * 0.5);
}

export function flowLabel(clients: readonly FlowNode[], upstreams: readonly FlowNode[], total: number): string {
  const side = (nodes: readonly FlowNode[]) => nodes.map((n) => `${n.name} ${n.sub}`).join(", ");
  return (
    `${countLabel(total, "request")} flow from ${countLabel(clients.length, "client node")} (${side(clients)}) ` +
    `through HysHys to ${countLabel(upstreams.length, "upstream node")} (${side(upstreams)})`
  );
}

// ---- Ribbon ----

export type DeltaTone = "up" | "down" | "flat";

export interface Delta {
  text: string;
  tone: DeltaTone;
}

// Percent change against the previous window. null when there is nothing to compare with.
export function percentDelta(current: number, previous: number): Delta | null {
  if (previous <= 0) return null;
  const pct = Math.round(((current - previous) / previous) * 100);
  if (pct === 0) return { text: "0%", tone: "flat" };
  return { text: `${pct > 0 ? "+" : "−"}${Math.abs(pct)}%`, tone: pct > 0 ? "up" : "down" };
}

export const failureRate = (errors: number, events: number) => (events > 0 ? (errors / events) * 100 : 0);

export function formatRate(rate: number): string {
  return `${rate.toFixed(rate > 0 && rate < 10 ? 1 : 0)}%`;
}

// Change of the failure rate in percentage points. More failures is "down" (bad), which the page draws in coral.
export function pointDelta(currentRate: number, previousRate: number, hadPrevious: boolean): Delta | null {
  if (!hadPrevious) return null;
  const diff = Math.round((currentRate - previousRate) * 10) / 10;
  if (diff === 0) return { text: "0 pt", tone: "flat" };
  return { text: `${diff > 0 ? "+" : "−"}${Math.abs(diff)} pt`, tone: diff > 0 ? "down" : "up" };
}

// ---- Needs attention ----

export type AttentionTone = "warn" | "bad" | "info";

export interface AttentionItem {
  id: string;
  tone: AttentionTone;
  title: string;
  detail: string;
  // The page that fixes it.
  to: string;
  action: string;
}

export const ERROR_SHARE_LIMIT = 0.05;

export interface AttentionInput {
  stats: OverviewStats;
  // undefined while the setting did not load.
  requireKey: boolean | undefined;
  // undefined while the version call did not load.
  version: VersionInfo | undefined;
  // Active Overview time window, forwarded to /traffic links when not the default 24h.
  window?: TimeWindow;
}

const clientName = (c: ClientStat) => c.client || "unknown client";

// The attention list, from data only (spec section 4). Order: what changes what leaves this machine first.
export function buildAttention({ stats, requireKey, version, window }: AttentionInput): AttentionItem[] {
  const items: AttentionItem[] = [];
  const clients = stats.by_client;

  if (stats.rule_errors > 0) {
    items.push({
      id: "rule-errors",
      tone: "bad",
      title: `${countLabel(stats.rule_errors, "rule")} could not be loaded`,
      detail: "Requests may leave this machine without those values hushed.",
      to: "/rules",
      action: "Fix",
    });
  }

  const withKeys = clients.filter((c) => c.has_key).length;
  if (requireKey === false && withKeys > 0) {
    items.push({
      id: "require-key",
      tone: "bad",
      title: "Anyone can call the proxy without a key",
      detail: `"Require API key" is off. ${withKeys} of ${countLabel(clients.length, "client")} already use keys.`,
      to: "/clients",
      action: "Review",
    });
  }

  for (const c of clients) {
    if (c.requests > 0 && c.errors / c.requests >= ERROR_SHARE_LIMIT) {
      const params = logFiltersToParams({ ...DEFAULT_LOG_FILTERS, client: c.client, errors: true });
      if (window && window !== "24h") params.set("range", window);
      items.push({
        id: `errors:${c.client}`,
        tone: "warn",
        title: `${clientName(c)} has failing requests`,
        detail: `${countLabel(c.errors, "request")} of ${c.requests.toLocaleString("en-US")} failed (${formatRate(failureRate(c.errors, c.requests))}).`,
        to: `/traffic?${params.toString()}`,
        action: "Show",
      });
    }
  }

  for (const c of clients) {
    if (c.rule_set !== "default") {
      items.push({
        id: `rule-set:${c.client}`,
        tone: "info",
        title: `${clientName(c)} uses the reduced set "${c.rule_set}"`,
        detail: "Rules left out of that set are not applied to this client.",
        to: `/rule-sets`,
        action: "Open",
      });
    }
  }

  const proxy = version?.proxy ?? null;
  if (version && proxy && versionsDiffer(version.ui, proxy)) {
    items.push({
      id: "version-mismatch",
      tone: "warn",
      title: "The proxy and the admin UI have different versions",
      detail: `Proxy ${proxy.version}, admin UI ${version.ui.version}.`,
      to: "/docs?tab=system",
      action: "Open",
    });
  }

  return items;
}

// ---- Requests over time ----

export interface ChartBar {
  ts: string;
  events: number;
  hits: number;
  // Hours the bar covers: 1, or 24 for a day.
  span: number;
}

export const MAX_BARS = 48;

// One bar per hour up to 48 hours, one per day beyond that (the last bar may cover fewer hours).
export function chartBars(series: readonly SeriesPoint[]): ChartBar[] {
  const span = series.length > MAX_BARS ? 24 : 1;
  const bars: ChartBar[] = [];
  for (let i = 0; i < series.length; i += span) {
    const chunk = series.slice(i, i + span);
    bars.push({
      ts: chunk[0].ts,
      events: chunk.reduce((s, p) => s + p.events, 0),
      hits: chunk.reduce((s, p) => s + p.hits, 0),
      span: chunk.length,
    });
  }
  return bars;
}

// "last 24 hours" for the page header, from the window's hours.
export function windowPhrase(hours: number): string {
  if (hours === 1) return "last hour";
  if (hours % 24 === 0) return `last ${hours / 24 === 1 ? "24 hours" : `${hours / 24} days`}`;
  return `last ${hours} hours`;
}
