import { act, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DashboardPage } from "@/pages/DashboardPage";
import { statusVariant } from "./status";

const stats = {
  events_total: 1234,
  events_last_hour: 12,
  hits_total: 56,
  debug_total: 7,
  sessions_total: 3,
  top_models: [
    { model: "claude-sonnet", count: 10 },
    { model: "gpt-4o", count: 5 },
  ],
};

const events = [
  { id: 4, session_id: "s", ts: "2026-01-10 11:59:00", client: "claude-code", model: "claude-sonnet", hits: 2, status: 200, duration_ms: 812 },
  { id: 3, session_id: null, ts: "2026-01-10 11:58:00", client: null, model: null, hits: 0, status: 404, duration_ms: null },
  { id: 2, session_id: null, ts: "2026-01-10 11:57:00", client: "cli", model: "gpt-4o", hits: 1, status: 502, duration_ms: 30 },
  { id: 1, session_id: null, ts: "2026-01-10 11:56:00", client: "cli", model: "gpt-4o", hits: 0, status: null, duration_ms: 5 },
];

type Answer = { status: number; body: unknown };

// Answers each admin route; a route can be changed per test.
function stubApi(routes: Partial<Record<"/api/stats" | "/api/events" | "/api/health", Answer>>) {
  const defaults: Record<string, Answer> = {
    "/api/stats": { status: 200, body: stats },
    "/api/events": { status: 200, body: { items: events, next_before: null } },
    "/api/health": { status: 200, body: { status: "ok", name: "hyshys-ui" } },
  };
  const answers: Record<string, Answer | undefined> = { ...defaults, ...routes };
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

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("dashboard cards", () => {
  it("shows the numbers from stats", async () => {
    stubApi({});
    render(<DashboardPage />);

    const card = (label: string) => screen.getByText(label).parentElement as HTMLElement;
    expect(await screen.findByText("1,234")).toBeInTheDocument();
    expect(card("Events")).toHaveTextContent("1,234");
    expect(card("Last hour")).toHaveTextContent("12");
    expect(card("Rule hits")).toHaveTextContent("56");
    expect(card("Debug rows")).toHaveTextContent("7");
    expect(card("Active sessions")).toHaveTextContent("3");
  });

  it("scales the top model bars to the largest count", async () => {
    stubApi({});
    render(<DashboardPage />);

    const bars = await screen.findAllByTestId("model-bar");
    expect(bars.map((b) => b.style.width)).toEqual(["100%", "50%"]);
    // "claude-sonnet" also appears in Recent requests, so look only inside the Top models card.
    const topCard = screen.getByText("Top models").parentElement?.parentElement as HTMLElement;
    expect(within(topCard).getByText("claude-sonnet")).toBeInTheDocument();
  });

  it("renders recent rows with status badge colours and dashes for missing values", async () => {
    stubApi({});
    render(<DashboardPage />);

    const table = await screen.findByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(4);
    expect(within(rows[0]).getByText("200")).toHaveClass("text-primary");
    expect(within(rows[0]).getByText("812 ms")).toBeInTheDocument();
    expect(within(rows[1]).getByText("404")).toHaveClass("text-warning");
    expect(within(rows[2]).getByText("502")).toHaveClass("text-destructive");
    expect(within(rows[3]).getByText("—")).toHaveClass("text-muted-foreground");
    expect(within(rows[1]).getAllByText("—").length).toBeGreaterThan(0);
  });

  it("reports the API as online when health answers", async () => {
    stubApi({});
    render(<DashboardPage />);

    expect(await screen.findByText("API online")).toBeInTheDocument();
  });

  it("reports the API as offline and shows the error when health fails", async () => {
    stubApi({ "/api/health": { status: 500, body: { error: "db is locked" } } });
    render(<DashboardPage />);

    expect(await screen.findByText("API offline")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("db is locked");
  });
});

describe("dashboard empty and error states", () => {
  it("does not crash on zeros and shows empty messages", async () => {
    stubApi({
      "/api/stats": {
        status: 200,
        body: { events_total: 0, events_last_hour: 0, hits_total: 0, debug_total: 0, sessions_total: 0, top_models: [] },
      },
      "/api/events": { status: 200, body: { items: [], next_before: null } },
    });
    render(<DashboardPage />);

    expect(await screen.findByText("No models yet.")).toBeInTheDocument();
    expect(screen.getByText("No requests yet.")).toBeInTheDocument();
    expect(screen.getAllByText("0")).toHaveLength(5);
  });

  it("shows the error text in the cards when stats fails", async () => {
    stubApi({ "/api/stats": { status: 500, body: { error: "stats broke" } } });
    render(<DashboardPage />);

    const alerts = await screen.findAllByText("stats broke");
    expect(alerts.length).toBeGreaterThanOrEqual(6);
    expect(screen.getByText("Recent requests")).toBeInTheDocument();
    expect(screen.getByRole("table")).toBeInTheDocument();
  });

  it("shows the error text in recent requests when events fails", async () => {
    stubApi({ "/api/events": { status: 503, body: { error: "events down" } } });
    render(<DashboardPage />);

    expect(await screen.findByText("events down")).toBeInTheDocument();
  });
});

describe("dashboard refresh", () => {
  it("asks for stats again every 10 s", async () => {
    vi.useFakeTimers();
    const fetchMock = stubApi({});
    render(<DashboardPage />);
    const statsCalls = () => fetchMock.mock.calls.filter((c) => String(c[0]) === "/api/stats").length;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(statsCalls()).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(statsCalls()).toBe(2);
  });
});

describe("status badge variants", () => {
  it.each([
    [200, "default"],
    [204, "default"],
    [404, "warning"],
    [500, "destructive"],
    [null, "outline"],
    [302, "outline"],
  ])("maps status %s to %s", (status, variant) => {
    expect(statusVariant(status).variant).toBe(variant);
  });
});
