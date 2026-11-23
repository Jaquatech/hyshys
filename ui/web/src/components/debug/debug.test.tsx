import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEBUG_CURL } from "./empty-state";
import { debugUrls, emailRun, legacyRun, locationSearch, rawRun, renderDebugPage, stubApi } from "./debug-test-helpers";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("debug page: table", () => {
  beforeEach(() => {
    stubApi({ runs: () => ({ items: [emailRun, rawRun], next_before: null }) });
  });

  it("lists the runs newest first with time, client, model, matches, rules and size", async () => {
    renderDebugPage();

    const table = await screen.findByRole("table", { name: "Debug runs" });
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(3); // header + two runs
    expect(rows[1]).toHaveTextContent("claude-code");
    expect(rows[1]).toHaveTextContent("claude-sonnet");
    expect(rows[1]).toHaveTextContent("1 match");
    expect(rows[1]).toHaveTextContent("EMAIL");
    expect(within(rows[1]).getByText("2 min ago")).toHaveAttribute("title");
    expect(rows[2]).toHaveTextContent("gpt-old");
    expect(rows[2]).toHaveTextContent("none");
    expect(rows[2]).toHaveTextContent(/\d+ B/);
  });

  it("loads older runs with the before cursor and appends them", async () => {
    const fetchMock = stubApi({
      runs: (url) =>
        url.searchParams.has("before") ? { items: [rawRun], next_before: null } : { items: [emailRun], next_before: 2 },
    });
    renderDebugPage();
    const table = await screen.findByRole("table", { name: "Debug runs" });
    expect(within(table).getAllByRole("row")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));

    await waitFor(() => expect(within(table).getAllByRole("row")).toHaveLength(3));
    const urls = debugUrls(fetchMock);
    expect(urls.some((u) => u.searchParams.get("before") === "2" && u.searchParams.get("limit") === "50")).toBe(true);
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });
});

describe("debug page: dialog", () => {
  it("opens on the compare tab, marks the matched value and highlights the row", async () => {
    stubApi({ runs: () => ({ items: [emailRun, rawRun], next_before: null }) });
    renderDebugPage();
    const table = await screen.findByRole("table", { name: "Debug runs" });
    const row = within(table).getAllByRole("row")[1];

    fireEvent.click(row);

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("claude-code · claude-sonnet");
    expect(within(dialog).getByRole("tab", { name: "Compare" })).toHaveAttribute("data-state", "active");
    // One changed line per side: the content line.
    expect(dialog.querySelectorAll('[data-changed="true"]')).toHaveLength(2);
    expect(within(dialog).getByText("anna@example.com", { selector: "mark" })).toBeInTheDocument();
    expect(row).toHaveAttribute("aria-selected", "true");
  });

  it("stacks Original above Cleaned in one column, not side by side", async () => {
    stubApi({ runs: () => ({ items: [emailRun], next_before: null }) });
    renderDebugPage();
    fireEvent.click(within(await screen.findByRole("table", { name: "Debug runs" })).getAllByRole("row")[1]);
    const dialog = await screen.findByRole("dialog");

    const original = within(dialog).getByRole("heading", { name: "Original" });
    const cleaned = within(dialog).getByRole("heading", { name: "Cleaned" });
    expect(original.compareDocumentPosition(cleaned) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const column = original.closest("section")?.parentElement;
    expect(column).toBe(cleaned.closest("section")?.parentElement);
    expect(column?.className).not.toContain("grid-cols-2");
    expect(column?.className).toContain("flex-col");
    expect(dialog.querySelector(".grid-cols-2")).toBeNull();
  });

  it("wraps long lines in the payload blocks and keeps the dialog inside the window", async () => {
    stubApi({ runs: () => ({ items: [emailRun], next_before: null }) });
    renderDebugPage();
    fireEvent.click(within(await screen.findByRole("table", { name: "Debug runs" })).getAllByRole("row")[1]);
    const dialog = await screen.findByRole("dialog");

    const blocks = dialog.querySelectorAll("pre");
    expect(blocks.length).toBeGreaterThan(0);
    for (const block of blocks) {
      expect(block.className).toContain("whitespace-pre-wrap");
      expect(block.className).toContain("break-words");
    }
    expect(dialog.className).toContain("max-h-[90dvh]");
    expect(dialog.className).toContain("w-[min(96vw,1100px)]");
    expect(dialog.className).not.toContain("overflow-x-auto");
    expect(dialog.className).toContain("overflow-hidden");
  });

  it("puts the two copy buttons in one flex row and leaves room for the close button", async () => {
    stubApi({ runs: () => ({ items: [emailRun], next_before: null }) });
    renderDebugPage();
    fireEvent.click(within(await screen.findByRole("table", { name: "Debug runs" })).getAllByRole("row")[1]);
    const dialog = await screen.findByRole("dialog");

    const copyOriginal = within(dialog).getByRole("button", { name: "Copy original" });
    const copyCleaned = within(dialog).getByRole("button", { name: "Copy cleaned" });
    expect(copyOriginal.parentElement).toBe(copyCleaned.parentElement);
    expect(copyOriginal.parentElement?.className).toContain("flex");
    expect(copyOriginal.parentElement?.className).toContain("gap-2");
    const header = copyOriginal.closest("[class*='pr-12']");
    expect(header).not.toBeNull();
    expect(within(dialog).getByRole("button", { name: "Close" })).toBeInTheDocument();
  });

  it("switches tabs and shows the original and cleaned payloads alone", async () => {
    stubApi({ runs: () => ({ items: [emailRun], next_before: null }) });
    renderDebugPage();
    fireEvent.click(within(await screen.findByRole("table", { name: "Debug runs" })).getAllByRole("row")[1]);
    const dialog = await screen.findByRole("dialog");

    fireEvent.mouseDown(within(dialog).getByRole("tab", { name: "Cleaned" }), { button: 0, ctrlKey: false });
    expect(within(dialog).getByRole("tab", { name: "Cleaned" })).toHaveAttribute("data-state", "active");
    expect(within(dialog).queryByRole("heading", { name: "Original" })).not.toBeInTheDocument();
    expect(within(dialog).getByText(/<EMAIL_1>/, { selector: "pre" })).toBeInTheDocument();
  });

  it("truncates long matched values with a title in the matches table", async () => {
    const longValue = "anna.with.a.very.long.address.that.goes.on.and.on@example.com";
    const longRun = {
      ...emailRun,
      original: { messages: [{ role: "user", content: `write to ${longValue}` }] },
      matches: [
        { message: 0, rule_name: "email", label: "EMAIL", placeholder: "<EMAIL_1>", start: 9, end: 9 + longValue.length, part: null, value: longValue },
      ],
    };
    stubApi({ runs: () => ({ items: [longRun], next_before: null }) });
    renderDebugPage();
    fireEvent.click(within(await screen.findByRole("table", { name: "Debug runs" })).getAllByRole("row")[1]);
    const dialog = await screen.findByRole("dialog");
    fireEvent.mouseDown(within(dialog).getByRole("tab", { name: "Matches" }), { button: 0, ctrlKey: false });

    const cell = within(dialog).getByText(longValue, { selector: "code" });
    expect(cell.closest("td")).toHaveAttribute("title", longValue);
    expect(cell.closest("td")?.className).toContain("truncate");
    expect(dialog.querySelector("table")?.className).toContain("table-fixed");
  });

  it("shows the matches with their original value", async () => {
    stubApi({ runs: () => ({ items: [emailRun], next_before: null }) });
    renderDebugPage();
    fireEvent.click(within(await screen.findByRole("table", { name: "Debug runs" })).getAllByRole("row")[1]);
    const dialog = await screen.findByRole("dialog");

    // Radix tabs switch on mousedown (not click).
    fireEvent.mouseDown(within(dialog).getByRole("tab", { name: "Matches" }), { button: 0, ctrlKey: false });

    expect(within(dialog).getByText("anna@example.com", { selector: "code" })).toBeInTheDocument();
    expect(within(dialog).getByText("<EMAIL_1>", { selector: "code" })).toBeInTheDocument();
  });

  it("shows '-' for a match stored without its original value", async () => {
    stubApi({ runs: () => ({ items: [legacyRun], next_before: null }) });
    renderDebugPage();
    fireEvent.click(within(await screen.findByRole("table", { name: "Debug runs" })).getAllByRole("row")[1]);
    const dialog = await screen.findByRole("dialog");

    fireEvent.mouseDown(within(dialog).getByRole("tab", { name: "Matches" }), { button: 0, ctrlKey: false });

    expect(within(dialog).getByText("-", { selector: "code" })).toBeInTheDocument();
    expect(within(dialog).getByText("<PHONE_1>", { selector: "code" })).toBeInTheDocument();
  });

  it("renders a raw-string column as it is on the Original tab", async () => {
    stubApi({ runs: () => ({ items: [rawRun], next_before: null }) });
    renderDebugPage();
    fireEvent.click(within(await screen.findByRole("table", { name: "Debug runs" })).getAllByRole("row")[1]);
    const dialog = await screen.findByRole("dialog");

    fireEvent.mouseDown(within(dialog).getByRole("tab", { name: "Original" }), { button: 0, ctrlKey: false });

    expect(within(dialog).getByText("not json {", { selector: "pre" })).toBeInTheDocument();
  });

  it("closes with Escape", async () => {
    stubApi({ runs: () => ({ items: [emailRun], next_before: null }) });
    renderDebugPage();
    fireEvent.click(within(await screen.findByRole("table", { name: "Debug runs" })).getAllByRole("row")[1]);
    const dialog = await screen.findByRole("dialog");

    fireEvent.keyDown(dialog, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("moves to the next and previous run with the arrow keys, and stops at the ends", async () => {
    stubApi({ runs: () => ({ items: [emailRun, rawRun], next_before: null }) });
    renderDebugPage();
    const table = await screen.findByRole("table", { name: "Debug runs" });
    fireEvent.click(within(table).getAllByRole("row")[1]);
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("claude-code · claude-sonnet");

    fireEvent.keyDown(dialog, { key: "ArrowDown" });
    expect(screen.getByRole("dialog")).toHaveTextContent("unknown client · gpt-old");
    // The page behind the open dialog is aria-hidden, so the rows need { hidden: true }.
    expect(within(table).getAllByRole("row", { hidden: true })[2]).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "ArrowDown" });
    expect(screen.getByRole("dialog")).toHaveTextContent("unknown client · gpt-old");

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "ArrowUp" });
    expect(screen.getByRole("dialog")).toHaveTextContent("claude-code · claude-sonnet");
  });

  it("copies the original payload to the clipboard", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    stubApi({ runs: () => ({ items: [emailRun], next_before: null }) });
    renderDebugPage();
    fireEvent.click(within(await screen.findByRole("table", { name: "Debug runs" })).getAllByRole("row")[1]);
    const dialog = await screen.findByRole("dialog");

    fireEvent.click(within(dialog).getByRole("button", { name: "Copy original" }));

    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("anna@example.com"));
  });

  it("shows 'Copy failed' when the clipboard is not available", async () => {
    Object.defineProperty(navigator, "clipboard", { value: undefined, writable: true, configurable: true });
    stubApi({ runs: () => ({ items: [emailRun], next_before: null }) });
    renderDebugPage();
    fireEvent.click(within(await screen.findByRole("table", { name: "Debug runs" })).getAllByRole("row")[1]);
    const dialog = await screen.findByRole("dialog");

    fireEvent.click(within(dialog).getByRole("button", { name: "Copy cleaned" }));

    expect(await within(dialog).findByRole("button", { name: "Copy failed" })).toBeInTheDocument();
  });
});

describe("debug page: clearing", () => {
  it("asks for confirmation, then deletes and empties the list", async () => {
    const fetchMock = stubApi({ runs: () => ({ items: [emailRun, rawRun], next_before: null }) });
    renderDebugPage();
    await screen.findByRole("table", { name: "Debug runs" });

    fireEvent.click(screen.getByRole("button", { name: "Clear all debug data" }));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Clear all debug data?");
    expect(fetchMock.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === "DELETE")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));

    expect(await screen.findByText("No debug rows yet")).toBeInTheDocument();
    // Other live regions (toasts, empty states) can be on the page too, so find the message by its text.
    expect(screen.getByText("Deleted 2 debug rows.")).toHaveAttribute("role", "status");
    const deletes = fetchMock.mock.calls.filter((c) => (c[1] as RequestInit | undefined)?.method === "DELETE");
    expect(deletes).toHaveLength(1);
    expect(String(deletes[0][0])).toBe("/api/debug");
  });
});

describe("debug page: polling", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  const flush = () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  const advance = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  it("refreshes every 5 s and stops when the pause switch is on", async () => {
    const fetchMock = stubApi({ runs: () => ({ items: [emailRun], next_before: null }) });
    renderDebugPage();
    await flush();
    expect(debugUrls(fetchMock)).toHaveLength(1);

    await advance(5_000);
    expect(debugUrls(fetchMock)).toHaveLength(2);

    fireEvent.click(screen.getByRole("switch", { name: "Pause auto refresh" }));
    await advance(20_000);
    expect(debugUrls(fetchMock)).toHaveLength(2);

    fireEvent.click(screen.getByRole("switch", { name: "Pause auto refresh" }));
    await advance(5_000);
    expect(debugUrls(fetchMock)).toHaveLength(3);
  });

  it("does not refresh while a run's dialog is open", async () => {
    const fetchMock = stubApi({ runs: () => ({ items: [emailRun], next_before: null }) });
    renderDebugPage();
    await flush();
    fireEvent.click(screen.getAllByRole("row")[1]);
    await flush();
    const opened = debugUrls(fetchMock).length;

    await advance(20_000);
    expect(debugUrls(fetchMock)).toHaveLength(opened);

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await advance(5_000);
    expect(debugUrls(fetchMock)).toHaveLength(opened + 1);
  });
});

describe("debug page: empty states", () => {
  it("explains how to send a test request, with the curl text", async () => {
    stubApi();
    renderDebugPage();

    expect(await screen.findByText("No debug rows yet")).toBeInTheDocument();
    expect(screen.getByText(DEBUG_CURL)).toBeInTheDocument();
    expect(DEBUG_CURL).toContain("http://127.0.0.1:8790/v1/chat/completions");
    expect(DEBUG_CURL).not.toContain("-H");
  });

  it("says that no run matches when filters are set, and Reset brings the filters back", async () => {
    stubApi();
    const { container } = renderDebugPage("/debug?matches=1");

    expect(await screen.findByText("No runs match these filters.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reset filters" }));

    await waitFor(() => expect(locationSearch(container)).toBe(""));
    expect(await screen.findByText("No debug rows yet")).toBeInTheDocument();
  });
});
