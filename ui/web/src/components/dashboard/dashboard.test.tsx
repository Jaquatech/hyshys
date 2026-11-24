import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DashboardPage } from "@/pages/DashboardPage";
import type { DashboardEvent, DashboardSession, DashboardStats, RuleStatus } from "@/lib/api-dashboard";

// The dashboard links to the Log page, so it renders inside a router.
function renderPage() {
  return render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>,
  );
}

const series = [
  { ts: "2026-01-10T10:00:00Z", events: 2, hits: 1, errors: 0 },
  { ts: "2026-01-10T11:00:00Z", events: 5, hits: 3, errors: 1 },
];

const stats: DashboardStats = {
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
  top_rules: [
    { rule_name: "email", label: "EMAIL", hits: 8, events: 5 },
    { rule_name: "ipv4", label: "IP", hits: 4, events: 2 },
  ],
  upstreams: [
    { upstream: "api.anthropic.com", model: "claude-sonnet", count: 30, errors: 2, avg_ms: 700 },
    { upstream: "api.openai.com", model: "gpt-4o", count: 10, errors: 0, avg_ms: null },
  ],
};

const sessions: DashboardSession[] = [
  {
    id: "s1",
    client: "claude-code",
    model: "claude-sonnet",
    upstream: "api.anthropic.com",
    first_ts: "2026-01-10 11:00:00",
    last_ts: "2026-01-10 11:59:00",
    events: 4,
    hits: 2,
    errors: 1,
    active: true,
  },
  {
    id: "s2",
    client: "cli",
    model: "gpt-4o",
    upstream: "api.openai.com",
    first_ts: "2026-01-10 11:30:00",
    last_ts: "2026-01-10 11:58:00",
    events: 2,
    hits: 0,
    errors: 0,
    active: true,
  },
];

const rules: RuleStatus = { version: 3, loaded: 5, errors: [] };

const failed: DashboardEvent[] = [
  {
    id: 3,
    session_id: null,
    ts: "2026-01-10 11:58:00",
    client: null,
    model: "gpt-4o",
    hits: 0,
    status: null,
    duration_ms: null,
    upstream: "api.openai.com",
    error: "upstream_timeout",
    error_detail: "upstream did not answer within 30 s",
    hit_rules: [],
  },
  {
    id: 2,
    session_id: null,
    ts: "2026-01-10 11:57:00",
    client: "claude-code",
    model: "claude-sonnet",
    hits: 1,
    status: 502,
    duration_ms: 30,
    upstream: "api.anthropic.com",
    error: "upstream_5xx",
    error_detail: null,
    hit_rules: [],
  },
  {
    id: 1,
    session_id: null,
    ts: "2026-01-10 11:56:00",
    client: null,
    model: "gpt-4o",
    hits: 0,
    status: 404,
    duration_ms: 5,
    upstream: "api.openai.com",
    error: null,
    error_detail: null,
    hit_rules: [],
  },
];

type Answer = { status: number; body: unknown };
type Routes = Partial<Record<"/api/stats" | "/api/sessions" | "/api/rules/status" | "/api/events", Answer>>;

// Answers each admin route by path; a route can be overridden per test. Query strings are read from the URL.
function stubApi(overrides: Routes = {}) {
  const answers: Record<string, Answer> = {
    "/api/stats": { status: 200, body: stats },
    "/api/sessions": { status: 200, body: sessions },
    "/api/rules/status": { status: 200, body: rules },
    "/api/events": { status: 200, body: { items: failed, next_before: null } },
    ...overrides,
  };
  const fetchMock = vi.fn(async (input: string) => {
    const path = new URL(input, "http://local").pathname;
    const answer = answers[path];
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

// The Card whose title is given (CardTitle -> CardHeader -> Card).
function card(title: string): HTMLElement {
  const el = screen.getByText(title).parentElement?.parentElement;
  if (!el) throw new Error(`no card titled ${title}`);
  return el;
}

// One KPI tile inside the window card, found by its label.
function tile(label: string): HTMLElement {
  const el = within(card("Last 24 h")).getByText(label).parentElement;
  if (!el) throw new Error(`no tile ${label}`);
  return el;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (document as unknown as Record<string, unknown>).visibilityState;
});

describe("hero and KPI tiles", () => {
  it("shows sessions_active as the big number and the total under it", async () => {
    stubApi();
    renderPage();

    expect(await screen.findByText("9 sessions in total")).toBeInTheDocument();
    expect(within(card("AI sessions")).getByText("3")).toBeInTheDocument();
    expect(within(card("AI sessions")).getByText("active now")).toBeInTheDocument();
  });

  it("shows the window numbers in the KPI tiles", async () => {
    stubApi();
    renderPage();

    expect(await within(card("Last 24 h")).findByText("40")).toBeInTheDocument();
    expect(within(tile("Requests")).getByText("40")).toBeInTheDocument();
    expect(within(tile("Rule hits")).getByText("21")).toBeInTheDocument();
    expect(within(tile("Avg upstream time")).getByText("812")).toBeInTheDocument();
    expect(within(tile("Avg upstream time")).getByText("ms")).toBeInTheDocument();
  });

  it("marks the error tile red when errors are above zero", async () => {
    stubApi();
    renderPage();

    const errors = await within(card("Last 24 h")).findByText("2");
    expect(errors).toHaveClass("text-destructive");
    expect(tile("Errors")).toHaveAttribute("data-danger", "true");
  });

  it("keeps the error tile neutral and shows '-' for a null average", async () => {
    stubApi({ "/api/stats": { status: 200, body: { ...stats, errors_window: 0, avg_duration_ms: null } } });
    renderPage();

    const errors = await within(card("Last 24 h")).findByText("0");
    expect(errors).not.toHaveClass("text-destructive");
    expect(tile("Errors")).not.toHaveAttribute("data-danger");
    expect(within(tile("Avg upstream time")).getByText("-")).toBeInTheDocument();
  });
});

describe("activity chart", () => {
  it("draws one point per hour and puts the hour numbers in a title", async () => {
    stubApi();
    renderPage();

    const hero = card("AI sessions");
    expect(await within(hero).findAllByTestId("chart-point")).toHaveLength(2);
    const titles = Array.from(hero.querySelectorAll("title")).map((t) => t.textContent ?? "");
    expect(titles[1]).toContain("5 events, 3 hits, 1 errors");
  });

  it("shows a tooltip with the hour's numbers on hover", async () => {
    stubApi();
    renderPage();

    const points = await within(card("AI sessions")).findAllByTestId("chart-point");
    const hoverArea = points[1].querySelector("rect");
    if (!hoverArea) throw new Error("no hover area");
    fireEvent.mouseEnter(hoverArea);
    expect(within(card("AI sessions")).getByText("5 events")).toBeInTheDocument();
  });

  it("does not crash on an all-zero series", async () => {
    const zeros = series.map((p) => ({ ...p, events: 0, hits: 0, errors: 0 }));
    stubApi({ "/api/stats": { status: 200, body: { ...stats, series: zeros } } });
    renderPage();

    const hero = card("AI sessions");
    expect(await within(hero).findAllByTestId("chart-point")).toHaveLength(2);
    expect(hero.innerHTML).not.toContain("NaN");
  });
});

describe("top rules and upstreams", () => {
  it("scales the rule bars to the largest hit count", async () => {
    stubApi();
    renderPage();

    const bars = await within(card("Top rules")).findAllByTestId("rule-bar");
    expect(bars.map((b) => b.style.width)).toEqual(["100%", "50%"]);
    expect(within(card("Top rules")).getByText("EMAIL")).toBeInTheDocument();
  });

  it("shows the empty text when no rule hit in the window", async () => {
    stubApi({ "/api/stats": { status: 200, body: { ...stats, top_rules: [] } } });
    renderPage();

    expect(await within(card("Top rules")).findByText("No rule hits in this window yet.")).toBeInTheDocument();
  });

  it("renders upstream rows with a red error cell and '-' for a null average", async () => {
    stubApi();
    renderPage();

    const table = within(card("Upstreams and models"));
    const rows = (await table.findAllByRole("row")).slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText("2")).toHaveClass("text-destructive");
    expect(within(rows[0]).getByText("700")).toBeInTheDocument();
    expect(within(rows[1]).getByText("api.openai.com")).toBeInTheDocument();
    expect(within(rows[1]).getByText("-")).toBeInTheDocument();
  });
});

describe("active sessions", () => {
  it("lists the sessions with an error badge where errors happened", async () => {
    stubApi();
    renderPage();

    const list = within(card("Active sessions"));
    expect(await list.findByText("claude-code")).toBeInTheDocument();
    expect(list.getByText("cli")).toBeInTheDocument();
    expect(list.getByText("1 errors")).toHaveClass("text-destructive");
    expect(list.getAllByText("1 errors")).toHaveLength(1);
  });

  it("asks for active sessions with a limit of 8", async () => {
    const fetchMock = stubApi();
    renderPage();

    await within(card("Active sessions")).findByText("claude-code");
    expect(callsTo(fetchMock, "/api/sessions")).toEqual(["/api/sessions?active=1&limit=8"]);
  });

  it("shows the empty text when nothing is active", async () => {
    stubApi({ "/api/sessions": { status: 200, body: [] } });
    renderPage();

    expect(await within(card("Active sessions")).findByText("No active sessions right now.")).toBeInTheDocument();
  });
});

describe("problems", () => {
  it("lists every rule compile error in a destructive line", async () => {
    stubApi({
      "/api/rules/status": {
        status: 200,
        body: { version: 4, loaded: 4, errors: ["rule 'card': bad pattern", "rule 'ipv4': bad pattern"] },
      },
    });
    renderPage();

    const engine = within(await screen.findByRole("region", { name: "Rule engine" }));
    expect(await engine.findByText("rule 'card': bad pattern")).toHaveClass("text-destructive");
    expect(engine.getByText("rule 'ipv4': bad pattern")).toHaveClass("text-destructive");
    expect(engine.queryByText("4 rules loaded")).not.toBeInTheDocument();
  });

  it("shows 'Proxy not reachable' when the rules status answers 502", async () => {
    stubApi({ "/api/rules/status": { status: 502, body: { error: "connect refused" } } });
    renderPage();

    const engine = within(await screen.findByRole("region", { name: "Rule engine" }));
    expect(await engine.findByText("Proxy not reachable")).toBeInTheDocument();
  });

  it("shows the loaded count in green when the rules are clean", async () => {
    stubApi();
    renderPage();

    expect(await screen.findByText("5 rules loaded")).toHaveClass("text-primary");
  });

  it("lists failed requests with status, client, model and the error detail", async () => {
    stubApi();
    renderPage();

    const failures = within(await screen.findByRole("region", { name: "Failed requests" }));
    expect(await failures.findByText("upstream did not answer within 30 s")).toBeInTheDocument();
    expect(failures.getByText("502")).toBeInTheDocument();
    expect(failures.getByText("claude-code")).toBeInTheDocument();
    expect(failures.getByText("claude-sonnet")).toBeInTheDocument();
    // Without a detail the error label stands in; a missing HTTP status shows a dash.
    expect(failures.getByText("Upstream 5xx")).toBeInTheDocument();
    expect(failures.getByText("Status 404")).toBeInTheDocument();
    // Two null clients and the badge of the row with no HTTP status.
    expect(failures.getAllByText("—")).toHaveLength(3);
    expect(screen.queryByText("No problems")).not.toBeInTheDocument();
  });

  it("links each failed request to the Log page with its status class, client and model", async () => {
    stubApi();
    renderPage();

    const failures = within(await screen.findByRole("region", { name: "Failed requests" }));
    await failures.findByText("upstream did not answer within 30 s");
    expect(failures.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([
      "/log?errors=1",
      "/log?model=gpt-4o&errors=1",
      "/log?client=claude-code&model=claude-sonnet&status=5xx",
      "/log?model=gpt-4o&status=4xx",
    ]);
  });

  it("says 'No problems' when the rules are clean and nothing failed", async () => {
    stubApi({ "/api/events": { status: 200, body: { items: [], next_before: null } } });
    renderPage();

    expect(await screen.findByText("No problems")).toBeInTheDocument();
    expect(await within(card("Problems")).findByText("No failed requests.")).toBeInTheDocument();
  });

  it("asks for the five latest failed requests", async () => {
    const fetchMock = stubApi();
    renderPage();

    await screen.findByText("upstream did not answer within 30 s");
    expect(callsTo(fetchMock, "/api/events")).toEqual(["/api/events?errors=1&limit=5"]);
  });
});

describe("time window", () => {
  it("asks for 24 hours at first and for 7 days after the 7 d button", async () => {
    const fetchMock = stubApi();
    renderPage();

    await screen.findByText("9 sessions in total");
    expect(callsTo(fetchMock, "/api/stats")).toEqual(["/api/stats?hours=24"]);

    fireEvent.click(screen.getByRole("button", { name: "7 d" }));
    expect(await screen.findByRole("button", { name: "7 d" })).toHaveAttribute("aria-pressed", "true");
    await screen.findByText("Last 7 d");
    expect(callsTo(fetchMock, "/api/stats")).toContain("/api/stats?hours=168");
  });
});

describe("independent cards", () => {
  it("shows the stats error in the stats cards only", async () => {
    stubApi({ "/api/stats": { status: 500, body: { error: "stats broke" } } });
    renderPage();

    expect(await within(card("AI sessions")).findByRole("alert")).toHaveTextContent("stats broke");
    expect(within(card("Last 24 h")).getByRole("alert")).toHaveTextContent("stats broke");
    expect(within(card("Top rules")).getByRole("alert")).toHaveTextContent("stats broke");
    expect(within(card("Upstreams and models")).getByRole("alert")).toHaveTextContent("stats broke");
    expect(await within(card("Active sessions")).findByText("claude-code")).toBeInTheDocument();
    expect(await within(card("Problems")).findByText("5 rules loaded")).toBeInTheDocument();
  });
});

describe("refresh", () => {
  it("asks again every 10 s while the tab is visible", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = stubApi();
    renderPage();

    await screen.findByText("9 sessions in total");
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

    await screen.findByText("9 sessions in total");
    const before = callsTo(fetchMock, "/api/stats").length;
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(callsTo(fetchMock, "/api/stats").length).toBe(before);
  });
});

describe("empty dashboard", () => {
  it("shows every empty state without crashing", async () => {
    stubApi({
      "/api/stats": {
        status: 200,
        body: { ...stats, series: [], top_rules: [], upstreams: [], sessions_active: 0, sessions_total: 0 },
      },
      "/api/sessions": { status: 200, body: [] },
      "/api/rules/status": { status: 200, body: { version: 1, loaded: 0, errors: [] } },
      "/api/events": { status: 200, body: { items: [], next_before: null } },
    });
    renderPage();

    expect(await screen.findByText("No rule hits in this window yet.")).toBeInTheDocument();
    expect(screen.getByText("No upstream traffic in this window yet.")).toBeInTheDocument();
    expect(screen.getByText("No data for this window.")).toBeInTheDocument();
    expect(await screen.findByText("No active sessions right now.")).toBeInTheDocument();
    expect(await screen.findByText("No problems")).toBeInTheDocument();
  });
});
