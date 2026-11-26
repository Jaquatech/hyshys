import { describe, expect, it } from "vitest";
import type { VersionInfo } from "@/lib/api-docs";
import type { ClientStat, OverviewStats } from "@/lib/api-overview";
import {
  buildAttention,
  chartBars,
  clientNodes,
  dotsPerSecond,
  percentDelta,
  pointDelta,
  upstreamNodes,
  windowPhrase,
} from "@/lib/overview";

const client = (over: Partial<ClientStat> = {}): ClientStat => ({
  client: "agentdesk",
  requests: 100,
  hits: 10,
  errors: 0,
  rule_set: "default",
  has_key: false,
  ...over,
});

const stats = (over: Partial<OverviewStats> = {}): OverviewStats => ({
  events_total: 0,
  events_last_hour: 0,
  hits_total: 0,
  debug_total: 0,
  sessions_total: 0,
  top_models: [],
  window_hours: 24,
  sessions_active: 0,
  events_window: 100,
  hits_window: 10,
  errors_window: 0,
  avg_duration_ms: null,
  series: [],
  top_rules: [],
  upstreams: [],
  by_client: [client()],
  by_upstream: [],
  by_label: [],
  previous: { events: 0, hits: 0, errors: 0, avg_duration_ms: null },
  rule_errors: 0,
  ...over,
});

const version = (ui: string, proxy: string | null): VersionInfo => {
  const build = (v: string) => ({ name: "x", version: v, commit: "abc", built: "unknown" });
  return { ui: { ...build(ui), builtSource: "unknown" }, proxy: proxy === null ? null : build(proxy) };
};

const ids = (items: { id: string }[]) => items.map((i) => i.id);

describe("buildAttention", () => {
  it("is empty when nothing is wrong", () => {
    expect(buildAttention({ stats: stats(), requireKey: true, version: version("1.0.0", "1.0.0") })).toEqual([]);
  });

  it("does not guess when the side calls did not load", () => {
    expect(buildAttention({ stats: stats({ by_client: [client({ has_key: true })] }), requireKey: undefined, version: undefined })).toEqual([]);
  });

  it("flags a client with 5% errors or more and links to its failed requests", () => {
    const items = buildAttention({
      stats: stats({ by_client: [client({ client: "n8n-flows", requests: 100, errors: 5 }), client({ client: "ok", errors: 4 })] }),
      requireKey: true,
      version: undefined,
    });
    expect(ids(items)).toEqual(["errors:n8n-flows"]);
    expect(items[0].to).toBe("/traffic?client=n8n-flows&errors=1");
  });

  it("flags Require API key off while a client has a key, and links to Clients", () => {
    const items = buildAttention({
      stats: stats({ by_client: [client({ has_key: true }), client({ client: "b" })] }),
      requireKey: false,
      version: undefined,
    });
    expect(ids(items)).toEqual(["require-key"]);
    expect(items[0].to).toBe("/clients");
    expect(items[0].detail).toContain("1 of 2 clients");
  });

  it("says nothing about Require API key when no client has a key, or when it is on", () => {
    expect(buildAttention({ stats: stats(), requireKey: false, version: undefined })).toEqual([]);
    expect(buildAttention({ stats: stats({ by_client: [client({ has_key: true })] }), requireKey: true, version: undefined })).toEqual([]);
  });

  it("flags a client on a rule set other than default and links to Rule sets", () => {
    const items = buildAttention({
      stats: stats({ by_client: [client({ client: "support-bot", rule_set: "dev-tools" })] }),
      requireKey: true,
      version: undefined,
    });
    expect(ids(items)).toEqual(["rule-set:support-bot"]);
    expect(items[0].title).toContain('"dev-tools"');
    expect(items[0].to).toBe("/rule-sets");
  });

  it("flags rule build errors and links to Rules", () => {
    const items = buildAttention({ stats: stats({ rule_errors: 2 }), requireKey: true, version: undefined });
    expect(ids(items)).toEqual(["rule-errors"]);
    expect(items[0].to).toBe("/rules");
  });

  it("flags a proxy and UI version mismatch and links to Version", () => {
    const items = buildAttention({ stats: stats(), requireKey: true, version: version("1.0.0", "1.1.0") });
    expect(ids(items)).toEqual(["version-mismatch"]);
    expect(items[0].to).toBe("/docs?tab=system");
  });

  it("ignores a proxy that did not answer and unknown versions", () => {
    expect(buildAttention({ stats: stats(), requireKey: true, version: version("1.0.0", null) })).toEqual([]);
    expect(buildAttention({ stats: stats(), requireKey: true, version: version("unknown", "1.0.0") })).toEqual([]);
  });
});

describe("flow nodes", () => {
  it("keeps up to 6 clients and groups the rest as others", () => {
    const rows = Array.from({ length: 9 }, (_, i) => client({ client: `c${i}`, requests: 9 - i }));
    const nodes = clientNodes(rows);
    expect(nodes).toHaveLength(6);
    expect(nodes.slice(0, 5).map((n) => n.name)).toEqual(["c0", "c1", "c2", "c3", "c4"]);
    expect(nodes[5]).toMatchObject({ others: true, name: "4 other clients", requests: 4 + 3 + 2 + 1 });
    expect(clientNodes(rows.slice(0, 6))).toHaveLength(6);
  });

  it("merges models into one upstream node and keeps up to 4", () => {
    const rows = [
      { upstream: "api.openai.com", model: "gpt-a", requests: 5 },
      { upstream: "api.openai.com", model: "gpt-b", requests: 9 },
      { upstream: "b", model: "m", requests: 8 },
      { upstream: "c", model: "m", requests: 7 },
      { upstream: "d", model: "m", requests: 6 },
      { upstream: "e", model: "m", requests: 5 },
    ];
    const nodes = upstreamNodes(rows);
    expect(nodes).toHaveLength(4);
    expect(nodes[0]).toMatchObject({ name: "api.openai.com", requests: 14 });
    expect(nodes[0].sub).toContain("gpt-b");
    expect(nodes[3]).toMatchObject({ others: true, name: "2 other upstreams", requests: 6 + 5 });
  });

  it("scales the dot rate with traffic and caps it at 3 a second", () => {
    expect(dotsPerSecond(0, 24)).toBe(0);
    expect(dotsPerSecond(1440, 24)).toBeCloseTo(0.5);
    expect(dotsPerSecond(100, 24)).toBeLessThan(dotsPerSecond(1440, 24));
    expect(dotsPerSecond(10_000_000, 1)).toBe(3);
  });
});

describe("deltas and chart", () => {
  it("gives the percent change, or nothing without a previous window", () => {
    expect(percentDelta(112, 100)).toEqual({ text: "+12%", tone: "up" });
    expect(percentDelta(50, 100)).toEqual({ text: "−50%", tone: "down" });
    expect(percentDelta(5, 0)).toBeNull();
  });

  it("gives the change of the failure rate in points; more failures is down", () => {
    expect(pointDelta(2.7, 1.8, true)).toEqual({ text: "+0.9 pt", tone: "down" });
    expect(pointDelta(1, 1, true)?.tone).toBe("flat");
    expect(pointDelta(1, 0, false)).toBeNull();
  });

  it("makes hourly bars up to 48 hours and daily bars beyond", () => {
    const point = (i: number) => ({ ts: `t${i}`, events: 1, hits: 2, errors: 0 });
    expect(chartBars(Array.from({ length: 24 }, (_, i) => point(i)))).toHaveLength(24);
    const days = chartBars(Array.from({ length: 168 }, (_, i) => point(i)));
    expect(days).toHaveLength(7);
    expect(days[0]).toMatchObject({ events: 24, hits: 48, span: 24 });
  });

  it("words the window for the page header", () => {
    expect(windowPhrase(1)).toBe("last hour");
    expect(windowPhrase(24)).toBe("last 24 hours");
    expect(windowPhrase(168)).toBe("last 7 days");
  });
});
