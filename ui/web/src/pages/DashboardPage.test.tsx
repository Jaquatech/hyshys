import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DashboardPage } from "@/pages/DashboardPage";
import type { OverviewStats } from "@/lib/api-overview";

const stats = (over: Partial<OverviewStats> = {}): OverviewStats =>
  ({
    events_window: 0,
    hits_window: 0,
    errors_window: 0,
    series: [],
    by_client: [],
    by_upstream: [],
    by_label: [],
    previous: { events: 0, hits: 0, errors: 0, avg_duration_ms: null },
    rule_errors: 0,
    ...over,
  }) as unknown as OverviewStats;

function mockApi(body: OverviewStats) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
    if (url.startsWith("/api/stats")) return json(body);
    if (url.startsWith("/api/settings/require-key")) return json({ enabled: true });
    if (url.startsWith("/api/rules/status")) return json({ version: 1, loaded: 12, errors: [] });
    return json({ error: "not found" }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
}

function renderPage() {
  render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("Overview page", () => {
  it("shows the three-step guide instead of the flow when the window has no events", async () => {
    mockApi(stats());
    renderPage();
    await screen.findByText("Name a client and create its key");
    expect(screen.getByText("Point the tool at HysHys")).toBeTruthy();
    expect(screen.getByText("Send a prompt")).toBeTruthy();
    expect(screen.queryByText("Live flow")).toBeNull();
    expect(screen.getByText("Nothing needs your attention.")).toBeTruthy();
  });

  it("shows the flow, the ribbon, the hushed groups and the clients table when there is traffic", async () => {
    mockApi(
      stats({
        events_window: 10,
        hits_window: 14,
        by_client: [{ client: "agentdesk", requests: 10, hits: 14, errors: 0, rule_set: "default", has_key: true }],
        by_upstream: [{ upstream: "api.openai.com", model: "gpt-x", requests: 10 }],
        by_label: [{ label: "EMAIL", hits: 14 }],
      }),
    );
    renderPage();
    await screen.findByText("Live flow");
    await waitFor(() => expect(screen.getByText("Values hushed")).toBeTruthy());
    expect(screen.getByText("People and contact")).toBeTruthy();
    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.queryByText(/Added by HysHys/)).toBeNull();
  });

  it("shows the client, the labels and the upstream of a relay-only window", async () => {
    mockApi(
      stats({
        events_window: 3,
        hits_window: 17,
        by_client: [{ client: "powershell", requests: 3, hits: 17, errors: 0, rule_set: "relay-set", has_key: false }],
        by_upstream: [{ upstream: "host.docker.internal:6101", model: "hook", requests: 3 }],
        by_label: [
          { label: "EMAIL", hits: 12 },
          { label: "PHONE", hits: 5 },
        ],
      }),
    );
    renderPage();
    await screen.findByText("Live flow");
    await waitFor(() => expect(screen.getByText("Values hushed")).toBeTruthy());
    expect(screen.getAllByText(/powershell/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/host\.docker\.internal:6101/).length).toBeGreaterThan(0);
    expect(screen.getByText("People and contact")).toBeTruthy();
    expect(screen.queryByText(/No client sent a request/)).toBeNull();
    expect(screen.queryByText(/Nothing was hushed/)).toBeNull();
    expect(screen.getByText(/AI providers and Relay targets/)).toBeTruthy();
  });
});
