import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DebugPage } from "@/pages/DebugPage";
import { DEBUG_CURL } from "./empty-state";

const sqliteTs = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");

// Row 2: parsed JSON columns with one email match. Row 1: an old row whose columns are raw strings, no matches.
const parsedRow = {
  id: 2,
  ts: sqliteTs(Date.now() - 2 * 60_000),
  client: "claude-code",
  model: "claude-sonnet",
  original: { messages: [{ role: "user", content: "Mail anna@example.com" }] },
  cleaned: { messages: [{ role: "user", content: "Mail <EMAIL_1>" }] },
  matches: [
    { message: 0, rule_name: "email", label: "EMAIL", placeholder: "<EMAIL_1>", start: 5, end: 21, part: null },
  ],
};
const rawRow = {
  id: 1,
  ts: sqliteTs(Date.now() - 3_600_000),
  client: null,
  model: "gpt-old",
  original: "not json {",
  cleaned: "not json {",
  matches: "[]",
};

function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

// Routes /api/debug by method and query; each test sets the pages it needs.
function stubDebugApi(pages: { newest: { items: unknown[]; next_before: number | null }; older?: unknown }) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, "http://local");
    if (init?.method === "DELETE") return respond({ deleted: 2 });
    if (url.searchParams.has("before")) return respond(pages.older ?? { items: [], next_before: null });
    return respond(pages.newest);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("debug page: list and detail", () => {
  beforeEach(() => {
    stubDebugApi({ newest: { items: [parsedRow, rawRow], next_before: null } });
  });

  it("lists the rows newest first with time, client, model and match count", async () => {
    render(<DebugPage />);

    const list = await screen.findByRole("list", { name: "Debug events" });
    const rows = within(list).getAllByRole("button");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("claude-code");
    expect(rows[0]).toHaveTextContent("claude-sonnet");
    expect(rows[0]).toHaveTextContent("1 match");
    expect(rows[1]).toHaveTextContent("0 matches");
    expect(within(rows[0]).getByText("2 min ago")).toHaveAttribute("title");
  });

  it("shows the newest row's matches and the side by side view by default", async () => {
    const { container } = render(<DebugPage />);

    expect(await screen.findByText("anna@example.com")).toBeInTheDocument();
    expect(screen.getByText("<EMAIL_1>", { selector: "code" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Side by side" })).toHaveAttribute("data-state", "active");
    // One changed line per side: the content line.
    expect(container.querySelectorAll('[data-changed="true"]')).toHaveLength(2);
  });

  it("switches the detail when another row is clicked, and shows 'No matches' for an old row", async () => {
    render(<DebugPage />);
    const list = await screen.findByRole("list", { name: "Debug events" });

    fireEvent.click(within(list).getAllByRole("button")[1]);

    expect(screen.getByText("No matches")).toBeInTheDocument();
    expect(within(list).getAllByRole("button")[1]).toHaveAttribute("aria-pressed", "true");
  });

  it("renders parsed JSON and raw-string columns", async () => {
    const { container } = render(<DebugPage />);
    await screen.findByText("anna@example.com");

    // Radix tabs switch on mousedown (not click), so the tab is activated with a mousedown.
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Original" }), { button: 0, ctrlKey: false });
    expect(container.querySelector("pre")).toHaveTextContent('"content": "Mail anna@example.com"');

    fireEvent.click(within(screen.getByRole("list", { name: "Debug events" })).getAllByRole("button")[1]);
    expect(container.querySelector("pre")).toHaveTextContent("not json {");
  });

  it("copies the original payload", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<DebugPage />);
    await screen.findByText("anna@example.com");

    fireEvent.click(screen.getByRole("button", { name: "Copy original" }));

    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("anna@example.com"));
  });
});

describe("debug page: paging", () => {
  it("loads older rows with the before cursor and appends them", async () => {
    const fetchMock = stubDebugApi({
      newest: { items: [parsedRow], next_before: 2 },
      older: { items: [rawRow], next_before: null },
    });
    render(<DebugPage />);
    await screen.findByRole("list", { name: "Debug events" });

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));

    const list = await screen.findByRole("list", { name: "Debug events" });
    await vi.waitFor(() => expect(within(list).getAllByRole("button")).toHaveLength(2));
    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.includes("before=2") && u.includes("limit=50"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });
});

describe("debug page: clearing", () => {
  it("asks for confirmation, then deletes and empties the list", async () => {
    const fetchMock = stubDebugApi({ newest: { items: [parsedRow, rawRow], next_before: null } });
    render(<DebugPage />);
    await screen.findByRole("list", { name: "Debug events" });

    fireEvent.click(screen.getByRole("button", { name: "Clear all debug data" }));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Clear all debug data?");
    expect(fetchMock.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === "DELETE")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));

    expect(await screen.findByText("No debug rows yet")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Deleted 2 debug rows.");
    const deletes = fetchMock.mock.calls.filter((c) => (c[1] as RequestInit | undefined)?.method === "DELETE");
    expect(deletes).toHaveLength(1);
    expect(String(deletes[0][0])).toBe("/api/debug");
  });
});

describe("debug page: polling", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  const flush = () => act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  const advance = (ms: number) => act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

  it("refreshes every 5 s and stops when the pause switch is on", async () => {
    const fetchMock = stubDebugApi({ newest: { items: [parsedRow], next_before: null } });
    render(<DebugPage />);
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await advance(5_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole("switch", { name: "Pause auto refresh" }));
    await advance(20_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole("switch", { name: "Pause auto refresh" }));
    await advance(5_000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("puts new rows on top and keeps the selected row", async () => {
    const newRow = { ...parsedRow, id: 3, model: "claude-opus" };
    let answer = { items: [parsedRow, rawRow], next_before: null };
    vi.stubGlobal("fetch", vi.fn(async () => respond(answer)));
    render(<DebugPage />);
    await flush();
    fireEvent.click(within(screen.getByRole("list", { name: "Debug events" })).getAllByRole("button")[1]);

    answer = { items: [newRow, parsedRow, rawRow], next_before: null };
    await advance(5_000);

    const rows = within(screen.getByRole("list", { name: "Debug events" })).getAllByRole("button");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("claude-opus");
    expect(rows[2]).toHaveAttribute("aria-pressed", "true");
  });
});

describe("debug page: empty state", () => {
  it("explains how to send a test request, with the curl text", async () => {
    stubDebugApi({ newest: { items: [], next_before: null } });
    render(<DebugPage />);

    expect(await screen.findByText("No debug rows yet")).toBeInTheDocument();
    expect(screen.getByText(DEBUG_CURL)).toBeInTheDocument();
    expect(DEBUG_CURL).toContain("http://127.0.0.1:8790/v1/chat/completions");
    expect(DEBUG_CURL).not.toContain("-H");
  });
});
