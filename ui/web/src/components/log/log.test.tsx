import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LogEvent } from "@/lib/api-log";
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

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// Answers the two list routes. `events` decides each answer from the query; "fail" simulates an unreachable API.
function stubApi(events: (params: URLSearchParams) => Page | "fail" = () => ({ items: rows, next_before: null })) {
  const fetchMock = vi.fn(async (input: string) => {
    const url = new URL(input, "http://local");
    if (url.pathname === "/api/filters") return json(filters);
    if (url.pathname === "/api/events") {
      const answer = events(url.searchParams);
      if (answer === "fail") throw new TypeError("Failed to fetch");
      return json(answer);
    }
    return json({}, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

// The request URLs sent to /api/events, with their query strings.
function eventCalls(fetchMock: ReturnType<typeof stubApi>): string[] {
  return fetchMock.mock.calls
    .map((c) => String(c[0]))
    .filter((url) => new URL(url, "http://local").pathname === "/api/events");
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/log" element={<LogPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

// The body rows of the events table, in order (the header row is skipped).
function bodyRows(): HTMLElement[] {
  return within(screen.getByRole("table", { name: "Proxy events" })).getAllByRole("row").slice(1);
}

// Waits until the three stubbed rows are on screen (the table header is always there, so it cannot be the signal).
const waitForRows = (count = 3) => waitFor(() => expect(bodyRows()).toHaveLength(count));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("event table", () => {
  it("renders the rows newest first with coloured status and the error detail", async () => {
    stubApi();
    renderAt("/log");

    await waitForRows();
    const [first, second, third] = bodyRows();
    expect(within(first).getByText("502")).toHaveClass("text-destructive");
    expect(within(second).getByText("404")).toHaveClass("text-warning");
    expect(within(third).getByText("200")).toHaveClass("text-primary");
    // The error cell shows the category and the start of the detail; the full text sits in the tooltip.
    expect(within(first).getByTitle("upstream said: overloaded")).toHaveTextContent("Upstream 5xx");
  });

  it("shows a rejected request in the failure colour and a missing status as the failure in words", async () => {
    stubApi(() => ({
      items: [event(5, { status: null, error: "rejected", model: null, client: null, upstream: null })],
      next_before: null,
    }));
    renderAt("/log");

    await waitForRows(1);
    // The status cell and the error cell both say "Rejected"; the status cell comes first.
    expect(within(bodyRows()[0]).getAllByText("Rejected")[0]).toHaveClass("text-destructive/60");
  });

  it("asks for the newest page of 50 rows and says when there are none", async () => {
    const fetchMock = stubApi(() => ({ items: [], next_before: null }));
    renderAt("/log");

    expect(await screen.findByText(/No events yet/)).toBeInTheDocument();
    expect(eventCalls(fetchMock)[0]).toBe("/api/events?limit=50");
  });
});

describe("filters", () => {
  it("sends the chosen client with the next query", async () => {
    const fetchMock = stubApi();
    renderAt("/log");

    const client = screen.getByLabelText("Client") as HTMLSelectElement;
    await within(client).findByRole("option", { name: "web" });
    fireEvent.change(client, { target: { value: "web" } });

    await waitFor(() => expect(eventCalls(fetchMock).at(-1)).toBe("/api/events?limit=50&client=web"));
    expect(client.value).toBe("web");
  });

  it("reads the filters from the URL, so a link from the Dashboard shows the same rows", async () => {
    const fetchMock = stubApi();
    renderAt("/log?status=4xx&client=web");

    await waitForRows();
    expect(eventCalls(fetchMock)[0]).toBe("/api/events?limit=50&client=web&status=4xx");
    expect((screen.getByLabelText("Status") as HTMLSelectElement).value).toBe("4xx");
  });

  it("says that no event matches when the filters hide everything, and resets them", async () => {
    stubApi((params) => (params.get("status") === "5xx" ? { items: [], next_before: null } : { items: rows, next_before: null }));
    renderAt("/log?status=5xx");

    expect(await screen.findByText("No events match these filters.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reset filters" }));
    await waitForRows();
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

    // Status is the fifth cell: the new row is on top, the loaded rows keep their order and nothing repeats.
    expect(bodyRows().map((r) => within(r).getAllByRole("cell")[4].textContent)).toEqual(["201", "502", "404", "200"]);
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
    expect(eventCalls(fetchMock)).toContain("/api/events?limit=50&before=1");
    expect(screen.queryByRole("button", { name: "Load older" })).not.toBeInTheDocument();
  });

  it("shows API unreachable when the admin API does not answer", async () => {
    stubApi(() => "fail");
    renderAt("/log");

    expect(await screen.findByRole("alert")).toHaveTextContent("API unreachable");
    expect(screen.queryByRole("table", { name: "Proxy events" })).not.toBeInTheDocument();
    expect(screen.queryByText(/No events yet/)).not.toBeInTheDocument();
  });
});

describe("detail dialog", () => {
  it("shows every field, the full error detail, the rule hits and a link to Debug", async () => {
    stubApi();
    renderAt("/log");

    await waitForRows();
    fireEvent.click(bodyRows()[0]);
    const dialog = await screen.findByRole("dialog");

    expect(within(dialog).getByText("upstream said: overloaded")).toBeInTheDocument();
    expect(within(dialog).getByText("api.anthropic.com")).toBeInTheDocument();
    expect(within(dialog).getByText("s-1")).toBeInTheDocument();
    expect(within(dialog).getByText(/IPV4: 3 hits/)).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "Debug runs for this client and model" })).toHaveAttribute(
      "href",
      "/debug?client=cli&model=claude-sonnet",
    );
  });

  it("moves to the neighbouring rows with the arrow keys and closes with Escape", async () => {
    stubApi();
    renderAt("/log");

    await waitForRows();
    fireEvent.click(bodyRows()[0]);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Event #3")).toBeInTheDocument();

    fireEvent.keyDown(dialog, { key: "ArrowDown" });
    expect(within(screen.getByRole("dialog")).getByText("Event #2")).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "ArrowUp" });
    expect(within(screen.getByRole("dialog")).getByText("Event #3")).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});
