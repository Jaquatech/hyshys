import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Histogram, LogEvent } from "@/lib/api-log";
import { LogPage } from "@/pages/LogPage";

type Page = { items: LogEvent[]; next_before: number | null };

const event = (id: number, over: Partial<LogEvent> = {}): LogEvent => ({
  id,
  session_id: null,
  ts: "2026-01-10 11:58:00",
  client: "cli",
  model: "claude-sonnet",
  hits: 0,
  status: 200,
  duration_ms: 230,
  upstream: "api.anthropic.com",
  error: null,
  error_detail: null,
  hit_rules: [],
  ...over,
});

// Newest first, as the API returns them.
const rows: LogEvent[] = [
  event(3, {
    session_id: "s-1",
    status: 502,
    error: "upstream_5xx",
    error_detail: "upstream said: overloaded",
    hits: 4,
    duration_ms: 812,
    hit_rules: [
      { rule_name: "ipv4", label: "IPV4", hits: 3 },
      { rule_name: "email", label: "EMAIL", hits: 1 },
    ],
  }),
  event(2, { client: "web", model: "gpt-4o", upstream: "api.openai.com", status: 404, error: "upstream_4xx", duration_ms: 40 }),
  event(1, { hit_rules: [{ rule_name: "email", label: "EMAIL", hits: 1 }], hits: 1 }),
];

const filters = { clients: ["cli", "web"], models: ["claude-sonnet", "gpt-4o"], upstreams: ["api.anthropic.com", "api.openai.com"] };

// Three hourly buckets, the middle one with the most requests.
const chart: Histogram = {
  bucket: "hour",
  buckets: [
    { start: "2026-01-10T10:00:00.000Z", ok: 2, client_error: 0, server_error: 1, rejected: 0, unreachable: 0 },
    { start: "2026-01-10T11:00:00.000Z", ok: 5, client_error: 1, server_error: 0, rejected: 2, unreachable: 1 },
    { start: "2026-01-10T12:00:00.000Z", ok: 0, client_error: 0, server_error: 0, rejected: 0, unreachable: 0 },
  ],
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// Answers the list and the histogram routes. `events` decides each list answer from its query, "fail" simulates an
// unreachable API; `histogram` does the same for the chart.
function stubApi(
  events: (params: URLSearchParams) => Page | "fail" = () => ({ items: rows, next_before: null }),
  histogram: (params: URLSearchParams) => Histogram | "fail" = () => chart,
) {
  const fetchMock = vi.fn(async (input: string) => {
    const url = new URL(input, "http://local");
    if (url.pathname === "/api/filters") return json(filters);
    if (url.pathname === "/api/events") {
      const answer = events(url.searchParams);
      if (answer === "fail") throw new TypeError("Failed to fetch");
      return json(answer);
    }
    if (url.pathname === "/api/events/histogram") {
      const answer = histogram(url.searchParams);
      if (answer === "fail") throw new TypeError("Failed to fetch");
      return json(answer);
    }
    return json({}, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

// The request URLs sent to /api/events (the list), with their query strings.
function eventCalls(fetchMock: ReturnType<typeof stubApi>): string[] {
  return fetchMock.mock.calls
    .map((c) => String(c[0]))
    .filter((url) => new URL(url, "http://local").pathname === "/api/events");
}

// Shows the query string of the current URL, so the tests can read the state the page keeps there.
function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.search}</output>;
}
const where = () => screen.getByTestId("where").textContent ?? "";

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/log"
          element={
            <>
              <LogPage />
              <Where />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

// The body rows of the events table, in order (the header row is skipped).
function bodyRows(): HTMLElement[] {
  return within(screen.getByRole("table", { name: "Proxy events" })).getAllByRole("row").slice(1);
}

// Waits until the stubbed rows are on screen (the table header is always there, so it cannot be the signal).
const waitForRows = (count = 3) => waitFor(() => expect(bodyRows()).toHaveLength(count));

// The side panel, once it is open.
const panel = () => screen.getByRole("complementary", { name: "Event details" });

// The value of a field in the side panel, by its term.
function field(term: string): string {
  const dt = within(panel()).getByText(term, { selector: "dt" });
  return dt.nextElementSibling?.textContent ?? "";
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("event table", () => {
  it("names each result in plain words, newest first, with the error detail", async () => {
    stubApi();
    renderAt("/log");

    await waitForRows();
    const [first, second, third] = bodyRows();
    expect(within(first).getByText("502 Provider failed")).toBeInTheDocument();
    expect(within(second).getByText("404 Provider refused")).toBeInTheDocument();
    expect(within(third).getByText("200 Answered")).toBeInTheDocument();
    // The error cell shows the category and the start of the detail; the full text sits in the tooltip.
    expect(within(first).getByTitle("upstream said: overloaded")).toHaveTextContent("Upstream 5xx");
    // The hushed count is its own column.
    expect(within(first).getAllByRole("cell")[4]).toHaveTextContent("4");
  });

  it("shows a request that never reached the provider as Refused by HysHys, with or without a status", async () => {
    stubApi(() => ({
      items: [
        event(6, { status: 401, error: "rejected", error_detail: "api key required", client: null }),
        event(5, { status: null, error: "rejected", model: null, client: null, upstream: null }),
      ],
      next_before: null,
    }));
    renderAt("/log");

    await waitForRows(2);
    const [keyRefused, rejected] = bodyRows();
    expect(within(keyRefused).getByText("401 Refused by HysHys")).toBeInTheDocument();
    expect(within(rejected).getByText("Refused by HysHys")).toBeInTheDocument();
  });

  it("shows an unreachable upstream with its own result word", async () => {
    stubApi(() => ({
      items: [event(7, { status: null, error: "upstream_unreachable" })],
      next_before: null,
    }));
    renderAt("/log");

    await waitForRows(1);
    expect(within(bodyRows()[0]).getByText("Upstream unreachable")).toBeInTheDocument();
  });

  it("badges the mode: AI for llm and for rows without a mode, Relay for relay", async () => {
    stubApi(() => ({
      items: [
        { ...event(9), mode: "relay" } as LogEvent,
        { ...event(8), mode: "llm" } as LogEvent,
        event(7),
      ],
      next_before: null,
    }));
    renderAt("/log");

    await waitForRows(3);
    const badges = bodyRows().map((r) => within(r).getAllByRole("cell")[6].textContent);
    expect(badges).toEqual(["Relay", "AI", "AI"]);
  });

  it("asks for the newest page of 50 rows for the preset range, and says when there are none", async () => {
    const fetchMock = stubApi(() => ({ items: [], next_before: null }));
    renderAt("/log");

    expect(await screen.findByText(/No events in this range/)).toBeInTheDocument();
    expect(eventCalls(fetchMock)[0]).toMatch(/^\/api\/events\?limit=50&since=/);
  });
});

describe("time range and histogram", () => {
  it("changes the query and the URL when a range is picked", async () => {
    const fetchMock = stubApi();
    renderAt("/log");
    await waitForRows();

    fireEvent.click(screen.getByRole("button", { name: "7 d" }));

    expect(where()).toContain("range=7d");
    expect(screen.getByRole("button", { name: "7 d" })).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => {
      const since = new URL(eventCalls(fetchMock).at(-1) ?? "", "http://local").searchParams.get("since");
      expect(since).not.toBeNull();
      const age = Date.now() - Date.parse(since ?? "");
      expect(Math.abs(age - 7 * 24 * 3_600_000)).toBeLessThan(60_000);
    });
  });

  it("sends a custom range as from and to, and keeps it in the URL", async () => {
    const fetchMock = stubApi();
    renderAt("/log?from=2026-01-10T10:00:00.000Z&to=2026-01-10T12:00:00.000Z");
    await waitForRows();

    expect(screen.getByRole("button", { name: "Custom" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("From")).toBeInTheDocument();
    expect(eventCalls(fetchMock)[0]).toMatch(/&since=2026-01-10T10%3A00%3A00\.000Z&until=2026-01-10T12%3A00%3A00\.000Z$/);
    expect(where()).toContain("from=2026-01-10T10");
  });

  it("draws one bar per bucket from the chart answer, with its caption", async () => {
    const fetchMock = stubApi();
    renderAt("/log");

    const group = await screen.findByRole("group", { name: "Requests over time" });
    expect(within(group).getAllByRole("button")).toHaveLength(3);
    expect(await screen.findByText(/· hourly · 12 requests · max 9$/)).toBeInTheDocument();
    const histogramCall = fetchMock.mock.calls.map((c) => String(c[0])).find((u) => u.includes("/events/histogram"));
    expect(histogramCall).toContain("bucket=hour");
  });

  it("sets the range to a clicked bar", async () => {
    stubApi();
    renderAt("/log");

    const group = await screen.findByRole("group", { name: "Requests over time" });
    fireEvent.click(within(group).getAllByRole("button")[1]);

    expect(screen.getByRole("button", { name: "Custom" })).toHaveAttribute("aria-pressed", "true");
    expect(where()).toContain(`from=${encodeURIComponent("2026-01-10T11:00:00.000Z")}`);
    expect(where()).toContain(`to=${encodeURIComponent("2026-01-10T12:00:00.000Z")}`);
  });

  it("shows the chart as unavailable when the admin API does not answer", async () => {
    stubApi(undefined, () => "fail");
    renderAt("/log");

    expect(await screen.findByText(/The chart is unavailable/)).toBeInTheDocument();
  });
});

describe("filters", () => {
  it("sends the chosen client with the next query", async () => {
    const fetchMock = stubApi();
    renderAt("/log");

    const client = screen.getByLabelText("Client") as HTMLSelectElement;
    await within(client).findByRole("option", { name: "web" });
    fireEvent.change(client, { target: { value: "web" } });

    await waitFor(() => expect(eventCalls(fetchMock).at(-1)).toMatch(/^\/api\/events\?limit=50&client=web&since=/));
    expect(client.value).toBe("web");
  });

  it("reads the filters from the URL, so a link from the Dashboard shows the same rows", async () => {
    const fetchMock = stubApi();
    renderAt("/log?status=4xx&client=web");

    await waitForRows();
    expect(eventCalls(fetchMock)[0]).toMatch(/^\/api\/events\?limit=50&client=web&status=4xx&since=/);
    expect(screen.getByRole("button", { name: "4xx" })).toHaveAttribute("aria-pressed", "true");
  });

  it("toggles status chips and combines them", async () => {
    const fetchMock = stubApi();
    renderAt("/log");
    await waitForRows();

    fireEvent.click(screen.getByRole("button", { name: "4xx" }));
    fireEvent.click(screen.getByRole("button", { name: "5xx" }));

    expect(screen.getByRole("button", { name: "4xx" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "5xx" })).toHaveAttribute("aria-pressed", "true");
    expect(where()).toContain("status=4xx%2C5xx");
    await waitFor(() => expect(eventCalls(fetchMock).at(-1)).toContain("status=4xx%2C5xx"));

    fireEvent.click(screen.getByRole("button", { name: "4xx" }));
    expect(screen.getByRole("button", { name: "4xx" })).toHaveAttribute("aria-pressed", "false");
    expect(where()).toContain("status=5xx");
    expect(where()).not.toContain("4xx");
  });

  it("debounces the search, sends it as q, and clears it with Escape", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = stubApi();
    renderAt("/log");
    await waitForRows();

    const search = screen.getByRole("searchbox", { name: "Search events" });
    expect(search).toHaveAttribute("placeholder", "Client, model or error text");
    fireEvent.change(search, { target: { value: "cli" } });
    // Nothing is sent while the typing goes on.
    expect(eventCalls(fetchMock).some((u) => u.includes("q="))).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    await waitFor(() => expect(eventCalls(fetchMock).at(-1)).toContain("q=cli"));
    expect(where()).toContain("q=cli");

    fireEvent.keyDown(search, { key: "Escape" });
    expect(search).toHaveValue("");
    expect(where()).not.toContain("q=");
  });

  it("says that no event matches when the filters hide everything, and resets them", async () => {
    stubApi((params) => (params.get("status") === "5xx" ? { items: [], next_before: null } : { items: rows, next_before: null }));
    renderAt("/log?status=5xx");

    expect(await screen.findByText("No events match these filters.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reset filters" }));
    await waitForRows();
  });

  it("says no event matches the search text, and clears it", async () => {
    stubApi((params) => (params.has("q") ? { items: [], next_before: null } : { items: rows, next_before: null }));
    renderAt("/log?q=nothing");

    expect(await screen.findByText(/No events match “nothing” in this range/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    await waitForRows();
  });

  it("restores the whole view from the URL on load", async () => {
    const fetchMock = stubApi();
    renderAt("/log?range=7d&status=5xx&q=api&group=status");

    // Grouped by status, the stub's three rows show under three headers.
    expect(await screen.findByText("Answered · 1")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "7 d" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "5xx" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("searchbox", { name: "Search events" })).toHaveValue("api");
    expect(screen.getByRole("checkbox", { name: "Group by status" })).toBeChecked();
    expect(eventCalls(fetchMock)[0]).toMatch(/^\/api\/events\?limit=50&status=5xx&q=api&since=/);
  });
});

describe("grouping", () => {
  it("groups the rows under status headers with their counts when asked", async () => {
    stubApi();
    renderAt("/log");
    await waitForRows();

    fireEvent.click(screen.getByRole("checkbox", { name: "Group by status" }));

    expect(where()).toContain("group=status");
    expect(await screen.findByText("Provider failed (5xx) · 1")).toBeInTheDocument();
    expect(screen.getByText("Provider refused (4xx) · 1")).toBeInTheDocument();
    expect(screen.getByText("Answered · 1")).toBeInTheDocument();
    // The rows are still there, under their headers.
    expect(bodyRows().length).toBe(3 + 3);
  });
});

describe("live updates", () => {
  it("puts new events on top about once a second, without duplicates", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let newest = false;
    const fetchMock = stubApi(() => ({ items: newest ? [event(4, { status: 201 }), ...rows] : rows, next_before: null }));
    renderAt("/log");
    await waitForRows();

    newest = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });

    // Result is the fourth cell: the new row is on top, the loaded rows keep their order and nothing repeats.
    expect(bodyRows().map((r) => within(r).getAllByRole("cell")[3].textContent)).toEqual([
      "201 Answered",
      "502 Provider failed",
      "404 Provider refused",
      "200 Answered",
    ]);
    expect(eventCalls(fetchMock).length).toBeGreaterThanOrEqual(2);
  });

  it("collects nothing while paused, and polls at once when resumed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = stubApi();
    renderAt("/log");
    await waitForRows();

    fireEvent.click(screen.getByRole("button", { name: "Live" }));
    expect(screen.getByRole("button", { name: "Paused" })).toBeInTheDocument();
    const before = eventCalls(fetchMock).length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(eventCalls(fetchMock).length).toBe(before);

    fireEvent.click(screen.getByRole("button", { name: "Paused" }));
    expect(screen.getByRole("button", { name: "Live" })).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(eventCalls(fetchMock).length).toBe(before + 1);
  });

  it("loads older rows with the before cursor of the last loaded row", async () => {
    const fetchMock = stubApi((params) =>
      params.get("before") === "1"
        ? { items: [event(0, { model: "older-model" })], next_before: null }
        : { items: rows, next_before: 1 },
    );
    renderAt("/log");

    fireEvent.click(await screen.findByRole("button", { name: "Load older" }));

    expect(await screen.findByText("older-model")).toBeInTheDocument();
    expect(eventCalls(fetchMock).some((u) => u.includes("limit=50&before=1&since="))).toBe(true);
    expect(screen.queryByRole("button", { name: "Load older" })).not.toBeInTheDocument();
  });

  it("shows API unreachable when the admin API does not answer", async () => {
    stubApi(() => "fail");
    renderAt("/log");

    expect(await screen.findByRole("alert")).toHaveTextContent("API unreachable");
    expect(screen.queryByRole("table", { name: "Proxy events" })).not.toBeInTheDocument();
    expect(screen.queryByText(/No events in this range/)).not.toBeInTheDocument();
  });
});

describe("side panel", () => {
  it("opens on a row click and shows every field, the error detail, the rule hits and a link to the Inspector", async () => {
    stubApi();
    renderAt("/log");

    await waitForRows();
    fireEvent.click(bodyRows()[0]);

    expect(within(panel()).getByText("upstream said: overloaded")).toBeInTheDocument();
    expect(within(panel()).getByRole("button", { name: "Copy error detail" })).toBeInTheDocument();
    expect(within(panel()).getByText("api.anthropic.com")).toBeInTheDocument();
    expect(within(panel()).getByText("s-1")).toBeInTheDocument();
    expect(within(panel()).getByText(/IPV4: 3 hits/)).toBeInTheDocument();
    expect(within(panel()).getByText("502 Provider failed")).toBeInTheDocument();
    expect(within(panel()).getByRole("link", { name: "Dry runs for this client and model" })).toHaveAttribute(
      "href",
      "/inspector?client=cli&model=claude-sonnet",
    );
  });

  it("shows the hushed values as tokens numbered per label, and the note about the debug URL", async () => {
    stubApi();
    renderAt("/log");

    await waitForRows();
    fireEvent.click(bodyRows()[0]);

    const hushed = within(panel()).getByRole("region", { name: "Hushed in this request" });
    const tokens = within(hushed)
      .getAllByRole("listitem")
      .map((li) => li.textContent)
      .filter((text) => text?.startsWith("<"));
    expect(tokens).toEqual(["<IPV4_1>", "<IPV4_2>", "<IPV4_3>", "<EMAIL_1>"]);
    expect(within(panel()).getByText(/send the same request to the debug URL/)).toBeInTheDocument();
  });

  it("says so when nothing was hushed", async () => {
    stubApi();
    renderAt("/log");

    await waitForRows();
    fireEvent.click(bodyRows()[1]);

    expect(within(panel()).getByText(/Nothing matched/)).toBeInTheDocument();
  });

  it("shows the mode badge and the rule set", async () => {
    stubApi(() => ({
      items: [{ ...event(4), mode: "relay", rule_set: "strict" } as LogEvent, event(3)],
      next_before: null,
    }));
    renderAt("/log");

    await waitForRows(2);
    fireEvent.click(bodyRows()[0]);
    expect(field("Mode")).toBe("Relay Relay (pass-through)");
    expect(field("Rule set")).toBe("strict");

    fireEvent.click(bodyRows()[1]);
    expect(field("Mode")).toBe("AI AI model (anonymize and restore)");
    expect(field("Rule set")).toBe("—");
  });

  it("shows Route and Rule set for a relay row in the API shape", async () => {
    stubApi(() => ({
      items: [
        { ...event(6), model: "orders", mode: "relay", route_id: "orders", rule_set: "default" } as LogEvent,
        { ...event(5), mode: "llm", route_id: null, rule_set: null } as LogEvent,
      ],
      next_before: null,
    }));
    renderAt("/log");

    await waitForRows(2);
    expect(within(bodyRows()[0]).getByText("Relay")).toBeInTheDocument();
    expect(within(bodyRows()[1]).getByText("AI")).toBeInTheDocument();
    fireEvent.click(bodyRows()[0]);
    expect(field("Mode")).toBe("Relay Relay (pass-through)");
    expect(field("Route")).toBe("orders");
    expect(field("Rule set")).toBe("default");
  });

  it("keeps the list visible and the selected row highlighted while the panel is open", async () => {
    stubApi();
    renderAt("/log");

    await waitForRows();
    fireEvent.click(bodyRows()[0]);

    expect(bodyRows()).toHaveLength(3);
    expect(bodyRows()[0]).toHaveAttribute("aria-selected", "true");
    expect(bodyRows()[1]).toHaveAttribute("aria-selected", "false");
  });

  it("moves the selection with the arrow keys and closes with Escape", async () => {
    stubApi();
    renderAt("/log");

    await waitForRows();
    fireEvent.click(bodyRows()[0]);
    expect(within(panel()).getByText("Event #3")).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: "ArrowDown" });
    expect(within(panel()).getByText("Event #2")).toBeInTheDocument();
    expect(bodyRows()[1]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(document.body, { key: "ArrowUp" });
    expect(within(panel()).getByText("Event #3")).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("complementary", { name: "Event details" })).not.toBeInTheDocument();
    expect(bodyRows()).toHaveLength(3);
  });

  it("shows the error once: the label, not 'Rejected (rejected)'", async () => {
    stubApi(() => ({
      items: [event(5, { status: null, error: "rejected", error_detail: "messages missing or empty" })],
      next_before: null,
    }));
    renderAt("/log");

    await waitForRows(1);
    fireEvent.click(bodyRows()[0]);

    expect(field("Error")).toBe("Rejected");
  });

  it("does not end the title with a dot when there is no model", async () => {
    stubApi(() => ({
      items: [event(5, { status: null, error: "rejected", model: null, client: "cli" })],
      next_before: null,
    }));
    renderAt("/log");

    await waitForRows(1);
    fireEvent.click(bodyRows()[0]);

    expect(within(panel()).getByRole("heading", { level: 2 })).toHaveTextContent(/^cli$/);
    expect(within(panel()).getByText("Refused by HysHys")).toBeInTheDocument();
  });

  it("copies the error detail", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    stubApi();
    renderAt("/log");

    await waitForRows();
    fireEvent.click(bodyRows()[0]);
    fireEvent.click(within(panel()).getByRole("button", { name: "Copy error detail" }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith("upstream said: overloaded"));
  });
});

describe("export CSV", () => {
  const readBlob = (blob: Blob) =>
    new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(blob);
    });

  it("downloads the loaded rows as metadata columns only", async () => {
    let saved: Blob | null = null;
    let filename = "";
    URL.createObjectURL = vi.fn((blob: Blob) => {
      saved = blob;
      return "blob:traffic";
    });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      filename = this.download;
    });
    stubApi();
    renderAt("/log");
    await waitForRows();

    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));

    expect(filename).toBe("hyshys-traffic.csv");
    const text = await readBlob(saved as unknown as Blob);
    const lines = text.trim().split("\r\n");
    expect(lines[0]).toBe("id,time,client,model,upstream,status,result,error,error_detail,duration_ms,hits,mode");
    expect(lines).toHaveLength(4);
    // The newest row first; the error detail is metadata, and a field with no value stays empty.
    expect(lines[1]).toBe("3,2026-01-10 11:58:00,cli,claude-sonnet,api.anthropic.com,502,Provider failed,upstream_5xx,upstream said: overloaded,812,4,llm");
    expect(lines[3]).toBe("1,2026-01-10 11:58:00,cli,claude-sonnet,api.anthropic.com,200,Answered,,,230,1,llm");
    vi.restoreAllMocks();
  });

  it("is disabled while there is nothing to export", async () => {
    stubApi(() => ({ items: [], next_before: null }));
    renderAt("/log");
    await screen.findByText(/No events in this range/);

    expect(screen.getByRole("button", { name: "Export CSV" })).toBeDisabled();
  });
});
