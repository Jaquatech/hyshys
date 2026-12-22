import { act, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DashboardPage } from "@/pages/DashboardPage";
import type { OverviewStats } from "@/lib/api-overview";

// The Overview links to other pages and reads ?w=, so it renders inside a router.
function renderPage(entry = "/") {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <DashboardPage />
    </MemoryRouter>,
  );
}

const series = [
  { ts: "2026-01-10T10:00:00Z", events: 2, hits: 1, errors: 0 },
  { ts: "2026-01-10T11:00:00Z", events: 5, hits: 3, errors: 1 },
];

// The new Overview fields are on top of the old stats shape.
const stats: OverviewStats = {
  events_total: 1234,
  events_last_hour: 12,
  hits_total: 56,
  debug_total: 7,
  sessions_total: 9,
  top_models: [{ model: "claude-sonnet", count: 10 }],
  window_hours: 24,
  sessions_active: 3,
  events_window: 40,
  hits_window: 21,
  errors_window: 2,
  avg_duration_ms: 812.4,
  series,
  top_rules: [{ rule_name: "email", label: "EMAIL", hits: 8, events: 5 }],
  upstreams: [{ upstream: "api.anthropic.com", model: "claude-sonnet", count: 30, errors: 2, avg_ms: 700 }],
  by_client: [
    { client: "claude-code", requests: 30, hits: 15, errors: 3, rule_set: "default", has_key: true },
    { client: "cli", requests: 10, hits: 6, errors: 0, rule_set: "default", has_key: false },
  ],
  by_upstream: [
    { upstream: "api.anthropic.com", model: "claude-sonnet", requests: 30 },
    { upstream: "api.openai.com", model: "gpt-4o", requests: 10 },
  ],
  by_label: [
    { label: "EMAIL", hits: 8 },
    { label: "IPV4", hits: 4 },
    { label: "PROJECT", hits: 1 },
  ],
  previous: { events: 20, hits: 10, errors: 0, avg_duration_ms: null },
  rule_errors: 0,
};

type Answer = { status: number; body: unknown };

// Answers each admin route by path; a route can be overridden per test. Unknown routes answer 404, so a failed side
// call (version, require key) is part of every test.
function stubApi(overrides: Record<string, Answer> = {}) {
  const answers: Record<string, Answer> = {
    "/api/stats": { status: 200, body: stats },
    "/api/rules/status": { status: 200, body: { version: 3, loaded: 5, errors: [] } },
    ...overrides,
  };
  const fetchMock = vi.fn(async (input: string) => {
    const answer = answers[new URL(input, "http://local").pathname];
    if (!answer) return new Response("{}", { status: 404 });
    return new Response(JSON.stringify(answer.body), {
      status: answer.status,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

// The request URLs sent to one path, with their query strings.
function callsTo(fetchMock: ReturnType<typeof stubApi>, path: string): string[] {
  return fetchMock.mock.calls
    .map((c) => String(c[0]))
    .filter((url) => new URL(url, "http://local").pathname === path);
}

// One ribbon cell, found by its label.
function cell(label: string): HTMLElement {
  // The clients table also has a "Requests" header, so take the label that sits in the ribbon (a description list).
  const term = screen.getAllByText(label).find((t) => t.closest("dl") !== null);
  const el = term?.parentElement;
  if (!el) throw new Error(`no ribbon cell ${label}`);
  return el;
}

const flowMap = () => screen.findByRole("img", { name: /flow from/ });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (document as unknown as Record<string, unknown>).visibilityState;
});

describe("flow and ribbon", () => {
  it("describes the flow with the counts and shows the window numbers in the ribbon", async () => {
    stubApi();
    renderPage();

    expect(await flowMap()).toHaveAccessibleName(/40 requests flow from 2 client nodes .* to 2 upstream nodes/);
    expect(within(cell("Requests")).getByText("40")).toBeInTheDocument();
    expect(within(cell("Requests")).getByText("+100%")).toBeInTheDocument();
    expect(within(cell("Values hushed")).getByText("21")).toBeInTheDocument();
    expect(screen.queryByText(/Added by HysHys/)).not.toBeInTheDocument();
  });

  it("counts the rules that failed to build as sent unredacted", async () => {
    stubApi({ "/api/stats": { status: 200, body: { ...stats, rule_errors: 2 } } });
    renderPage();

    await flowMap();
    expect(within(cell("Sent unredacted (rule errors)")).getByText("2")).toBeInTheDocument();
  });
});

describe("requests chart", () => {
  it("draws the series and totals it in the label", async () => {
    stubApi();
    renderPage();

    expect(await screen.findByRole("img", { name: /Requests per hour: 7 requests and 4 values hushed/ })).toBeInTheDocument();
  });

  it("does not crash on an all-zero series", async () => {
    const zeros = series.map((p) => ({ ...p, events: 0, hits: 0, errors: 0 }));
    stubApi({ "/api/stats": { status: 200, body: { ...stats, series: zeros } } });
    renderPage();

    const chart = await screen.findByRole("img", { name: /Requests per hour: 0 requests/ });
    expect(chart.innerHTML).not.toContain("NaN");
  });
});

describe("what was hushed and clients", () => {
  it("groups the labels, unknown labels under 'Your rules'", async () => {
    stubApi();
    renderPage();

    expect(await screen.findByText("People and contact")).toBeInTheDocument();
    expect(screen.getByText("Network")).toBeInTheDocument();
    expect(screen.getByText("Your rules")).toBeInTheDocument();
  });

  it("shows the empty text when nothing was hushed", async () => {
    stubApi({ "/api/stats": { status: 200, body: { ...stats, by_label: [] } } });
    renderPage();

    expect(await screen.findByText("Nothing was hushed in this window.")).toBeInTheDocument();
  });

  it("lists the clients, with the key badge only where a key exists", async () => {
    stubApi();
    renderPage();

    const table = within(await screen.findByRole("table"));
    const rows = table.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText("claude-code")).toBeInTheDocument();
    expect(within(rows[0]).getByText("key")).toBeInTheDocument();
    expect(within(rows[1]).queryByText("key")).not.toBeInTheDocument();
  });
});

describe("needs attention", () => {
  it("links a client with failing requests to the Traffic page", async () => {
    stubApi();
    renderPage();

    const link = await screen.findByRole("link", { name: /claude-code has failing requests/ });
    expect(link.getAttribute("href")).toMatch(/^\/traffic\?/);
    expect(link.getAttribute("href")).toContain("client=claude-code");
  });

  it("preserves the Overview time window on failing-client and Open traffic links", async () => {
    stubApi();
    renderPage("/?w=30d");

    const failLink = await screen.findByRole("link", { name: /claude-code has failing requests/ });
    expect(failLink.getAttribute("href")).toContain("client=claude-code");
    expect(failLink.getAttribute("href")).toContain("range=30d");
    const trafficLink = screen.getByRole("link", { name: "Open traffic" });
    expect(trafficLink).toHaveAttribute("href", "/traffic?range=30d");
  });

  it("lists the rule compile errors with a link to the Rules page", async () => {
    stubApi({ "/api/stats": { status: 200, body: { ...stats, rule_errors: 2 } } });
    renderPage();

    const link = await screen.findByRole("link", { name: "Fix: 2 rules could not be loaded" });
    expect(link).toHaveAttribute("href", "/rules");
  });

  it("says nothing needs attention when clients are healthy", async () => {
    const healthy = stats.by_client.map((c) => ({ ...c, errors: 0 }));
    stubApi({ "/api/stats": { status: 200, body: { ...stats, by_client: healthy } } });
    renderPage();

    await flowMap();
    expect(screen.getByText("Nothing needs your attention.")).toBeInTheDocument();
  });

  it("does not fail the page when the side calls fail", async () => {
    stubApi({ "/api/rules/status": { status: 502, body: { error: "connect refused" } } });
    renderPage();

    expect(await flowMap()).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("time window", () => {
  it("asks for 24 hours by default and for 7 days with ?w=7d", async () => {
    const first = stubApi();
    const view = renderPage();
    await flowMap();
    expect(callsTo(first, "/api/stats")).toEqual(["/api/stats?hours=24"]);
    view.unmount();

    const second = stubApi();
    renderPage("/?w=7d");
    await flowMap();
    expect(callsTo(second, "/api/stats")).toEqual(["/api/stats?hours=168"]);
    expect(screen.getByText(/last 7 days/)).toBeInTheDocument();
  });
});

describe("independent calls", () => {
  it("shows an unreachable notice when the stats call fails", async () => {
    stubApi({ "/api/stats": { status: 500, body: { error: "stats broke" } } });
    renderPage();

    expect(await screen.findByRole("alert")).toHaveTextContent("API unreachable");
  });
});

describe("refresh", () => {
  it("asks again every 10 s while the tab is visible", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = stubApi();
    renderPage();

    await flowMap();
    const before = callsTo(fetchMock, "/api/stats").length;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(callsTo(fetchMock, "/api/stats").length).toBe(before + 1);
  });

  it("does not ask while the tab is hidden", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = stubApi();
    renderPage();

    await flowMap();
    const before = callsTo(fetchMock, "/api/stats").length;
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(callsTo(fetchMock, "/api/stats").length).toBe(before);
  });
});

describe("empty and older answers", () => {
  it("shows the connect guide and every empty state without crashing", async () => {
    stubApi({
      "/api/stats": {
        status: 200,
        body: { ...stats, events_window: 0, series: [], by_client: [], by_upstream: [], by_label: [] },
      },
    });
    renderPage();

    expect(await screen.findByText("No requests yet")).toBeInTheDocument();
    expect(screen.getByText("Nothing was hushed in this window.")).toBeInTheDocument();
    expect(screen.getByText("No client sent a request in this window.")).toBeInTheDocument();
    expect(screen.getByText("Nothing needs your attention.")).toBeInTheDocument();
  });

  it("does not crash on the old stats shape without the Overview fields", async () => {
    const old: Record<string, unknown> = { ...stats };
    for (const key of ["by_client", "by_upstream", "by_label", "previous", "rule_errors"]) delete old[key];
    stubApi({ "/api/stats": { status: 200, body: old } });
    renderPage();

    expect(await flowMap()).toBeInTheDocument();
    expect(screen.getByText("Nothing was hushed in this window.")).toBeInTheDocument();
    expect(screen.getByText("No client sent a request in this window.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows Shadow badges and would_hush breakdown when shadow traffic is present", async () => {
    stubApi({
      "/api/stats": {
        status: 200,
        body: {
          ...stats,
          shadow_events_window: 3,
          would_hush_window: 4,
          would_hush_by_label: [{ label: "EMAIL", hits: 4 }],
          would_hush_by_client: [{ client: "claude-code", shadow_requests: 3, would_hush: 4 }],
        },
      },
    });
    renderPage();

    expect(await screen.findByText("Would hush (shadow)")).toBeInTheDocument();
    expect(screen.getAllByText("Shadow").length).toBeGreaterThanOrEqual(2);
  });
});
