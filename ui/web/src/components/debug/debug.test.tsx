import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEBUG_CURL } from "./empty-state";
import { debugUrls, emailRun, legacyRun, locationSearch, rawRun, renderDebugPage, stubApi } from "./debug-test-helpers";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const runList = () => screen.findByRole("listbox", { name: "Debug runs" });
const detail = () => screen.findByRole("region", { name: "Dry run" });
const title = (text: RegExp) => screen.getByRole("heading", { name: text });

describe("inspector: run list", () => {
  beforeEach(() => {
    stubApi({ runs: () => ({ items: [emailRun, rawRun], next_before: null }) });
  });

  it("lists the runs newest first with client, model, hushed values and age", async () => {
    renderDebugPage();

    const options = within(await runList()).getAllByRole("option");
    expect(options).toHaveLength(2);
    expect(options[0]).toHaveTextContent("#2 claude-code");
    expect(options[0]).toHaveTextContent("claude-sonnet");
    expect(within(options[0]).getByTitle("1 value hushed")).toHaveTextContent("1");
    expect(within(options[0]).getByText("2 min ago")).toHaveAttribute("title");
    expect(options[1]).toHaveTextContent("#1 unknown client");
    expect(options[1]).toHaveTextContent("gpt-old");
    expect(within(options[1]).getByTitle("0 values hushed")).toBeInTheDocument();
  });

  it("shows the newest run first and selects another one on click", async () => {
    renderDebugPage();
    const options = within(await runList()).getAllByRole("option");
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    expect(title(/^Dry run #2 · claude-code · claude-sonnet$/)).toBeInTheDocument();

    fireEvent.click(options[1]);

    expect(title(/^Dry run #1 · unknown client · gpt-old$/)).toBeInTheDocument();
    expect(options[1]).toHaveAttribute("aria-selected", "true");
    expect(options[0]).toHaveAttribute("aria-selected", "false");
  });

  it("selects a focused run with Enter", async () => {
    renderDebugPage();
    const options = within(await runList()).getAllByRole("option");

    fireEvent.keyDown(options[1], { key: "Enter" });

    expect(title(/^Dry run #1/)).toBeInTheDocument();
  });

  it("shows fallbacks when client and model are empty strings", async () => {
    const emptyRun = { ...rawRun, id: 4, client: "", model: "" };
    stubApi({ runs: () => ({ items: [emptyRun], next_before: null }) });
    renderDebugPage();

    const options = within(await runList()).getAllByRole("option");
    expect(options[0]).toHaveTextContent("#4 unknown client");
    expect(options[0]).toHaveTextContent("no model");
    expect(title(/^Dry run #4 · unknown client · no model$/)).toBeInTheDocument();
  });

  it("loads older runs with the before cursor and appends them", async () => {
    const fetchMock = stubApi({
      runs: (url) =>
        url.searchParams.has("before") ? { items: [rawRun], next_before: null } : { items: [emailRun], next_before: 2 },
    });
    renderDebugPage();
    const list = await runList();
    expect(within(list).getAllByRole("option")).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));

    await waitFor(() => expect(within(list).getAllByRole("option")).toHaveLength(2));
    const urls = debugUrls(fetchMock);
    expect(urls.some((u) => u.searchParams.get("before") === "2" && u.searchParams.get("limit") === "50")).toBe(true);
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });
});

describe("inspector: side-by-side diff", () => {
  it("shows the client's text with the real value and the upstream text with the token", async () => {
    stubApi({ runs: () => ({ items: [emailRun, rawRun], next_before: null }) });
    renderDebugPage();
    await detail();

    const sent = screen.getByRole("region", { name: "Sent by the client" });
    const upstream = screen.getByRole("region", { name: "Would be sent upstream" });
    const raw = within(sent).getByText("anna@example.com");
    expect(raw).toHaveAttribute("data-kind", "raw");
    const token = within(upstream).getByText("<EMAIL_1>");
    expect(token).toHaveAttribute("data-kind", "token");
    expect(within(upstream).queryByText("anna@example.com")).not.toBeInTheDocument();
    expect(within(sent).queryByText("<EMAIL_1>")).not.toBeInTheDocument();
    // The two sides sit in one container, the client's side first.
    expect(sent.parentElement).toBe(upstream.parentElement);
    expect(sent.compareDocumentPosition(upstream) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // One changed line per side: the content line.
    expect(document.querySelectorAll('[data-changed="true"]')).toHaveLength(2);
  });

  it("renders a raw-string column as it is, on both sides", async () => {
    stubApi({ runs: () => ({ items: [rawRun], next_before: null }) });
    renderDebugPage();
    await detail();

    expect(within(screen.getByRole("region", { name: "Sent by the client" })).getByText("not json {")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Would be sent upstream" })).getByText("not json {")).toBeInTheDocument();
  });

  it("copies the original payload to the clipboard", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    stubApi({ runs: () => ({ items: [emailRun], next_before: null }) });
    renderDebugPage();

    fireEvent.click(within(await detail()).getByRole("button", { name: "Copy original" }));

    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("anna@example.com"));
  });

  it("shows 'Copy failed' when the clipboard is not available", async () => {
    Object.defineProperty(navigator, "clipboard", { value: undefined, writable: true, configurable: true });
    stubApi({ runs: () => ({ items: [emailRun], next_before: null }) });
    renderDebugPage();

    fireEvent.click(within(await detail()).getByRole("button", { name: "Copy cleaned" }));

    expect(await screen.findByRole("button", { name: "Copy failed" })).toBeInTheDocument();
  });
});

describe("inspector: matches", () => {
  const matchesPanel = () => screen.findByRole("region", { name: "Matches" });

  it("shows the matches with the real value and the token", async () => {
    stubApi({ runs: () => ({ items: [emailRun], next_before: null }) });
    renderDebugPage();
    const panel = await matchesPanel();

    expect(within(panel).getByText("anna@example.com")).toHaveAttribute("data-kind", "raw");
    expect(within(panel).getByText("<EMAIL_1>")).toHaveAttribute("data-kind", "token");
  });

  it("shows '-' for a match stored without its original value", async () => {
    stubApi({ runs: () => ({ items: [legacyRun], next_before: null }) });
    renderDebugPage();
    const panel = await matchesPanel();

    expect(within(panel).getByText("-", { selector: "td" })).toBeInTheDocument();
    expect(within(panel).getByText("<PHONE_1>")).toBeInTheDocument();
  });

  it("keeps the full long value in the cell title", async () => {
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
    const panel = await matchesPanel();

    const cell = within(panel).getByText(longValue);
    expect(cell.closest("td")).toHaveAttribute("title", longValue);
  });

  it("says so when a run has no matches", async () => {
    stubApi({ runs: () => ({ items: [rawRun], next_before: null }) });
    renderDebugPage();

    expect(within(await matchesPanel()).getByText("No matches")).toBeInTheDocument();
  });
});

describe("inspector: stepping through runs", () => {
  beforeEach(() => {
    stubApi({ runs: () => ({ items: [emailRun, rawRun], next_before: null }) });
  });

  it("moves with the Previous and Next buttons, which are disabled at the ends", async () => {
    renderDebugPage();
    const panel = await detail();
    const previous = within(panel).getByRole("button", { name: "Previous" });
    const next = within(panel).getByRole("button", { name: "Next" });
    expect(previous).toBeDisabled();
    expect(next).toBeEnabled();

    fireEvent.click(next);

    expect(title(/^Dry run #1 · unknown client · gpt-old$/)).toBeInTheDocument();
    expect(within(await detail()).getByRole("button", { name: "Next" })).toBeDisabled();

    fireEvent.click(within(await detail()).getByRole("button", { name: "Previous" }));
    expect(title(/^Dry run #2 · claude-code/)).toBeInTheDocument();
  });

  it("moves with the arrow keys and stops at the ends", async () => {
    renderDebugPage();
    const options = within(await runList()).getAllByRole("option");

    fireEvent.keyDown(document.body, { key: "ArrowUp" });
    expect(title(/^Dry run #2/)).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: "ArrowDown" });
    expect(title(/^Dry run #1 · unknown client · gpt-old$/)).toBeInTheDocument();
    expect(options[1]).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(document.body, { key: "ArrowDown" });
    expect(title(/^Dry run #1/)).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: "ArrowUp" });
    expect(title(/^Dry run #2/)).toBeInTheDocument();
  });

  it("ignores the arrow keys while a field has the focus", async () => {
    renderDebugPage();
    await detail();
    const field = screen.getAllByRole("combobox")[0];

    fireEvent.keyDown(field, { key: "ArrowDown" });

    expect(title(/^Dry run #2/)).toBeInTheDocument();
  });
});

describe("inspector: retention banner", () => {
  const banner = () => screen.findByRole("note");

  it("says 24 hours when the admin API gives no retention", async () => {
    stubApi();
    renderDebugPage();

    const note = await banner();
    expect(note).toHaveTextContent("Contains real prompt text.");
    expect(note).toHaveTextContent("deleted automatically after 24 hours");
  });

  it("uses the retention from /api/version when it has one", async () => {
    stubApi({ version: { ui: {}, proxy: null, system: { debug_retention_hours: 12 } } });
    renderDebugPage();

    await waitFor(async () => expect(await banner()).toHaveTextContent("after 12 hours"));
  });

  it("writes whole days for a long retention", async () => {
    stubApi({ version: { system: { debug_retention_hours: 72 } } });
    renderDebugPage();

    await waitFor(async () => expect(await banner()).toHaveTextContent("after 3 days"));
  });
});

describe("inspector: clearing", () => {
  it("asks for confirmation, then deletes and empties the list", async () => {
    const fetchMock = stubApi({ runs: () => ({ items: [emailRun, rawRun], next_before: null }) });
    renderDebugPage();
    await runList();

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

describe("inspector: polling", () => {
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

  it("keeps refreshing while a run is shown, and the picked run stays picked", async () => {
    const newer = { ...emailRun, id: 3 };
    let items = [emailRun, rawRun];
    const fetchMock = stubApi({ runs: () => ({ items, next_before: null }) });
    renderDebugPage();
    await flush();
    fireEvent.click(within(await runList()).getAllByRole("option")[1]);
    expect(within(await runList()).getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");
    expect(within(await detail()).getByRole("heading", { name: /^Dry run #1/ })).toBeInTheDocument();
    const before = debugUrls(fetchMock).length;

    items = [newer, emailRun, rawRun];
    await advance(5_000);

    expect(debugUrls(fetchMock)).toHaveLength(before + 1);
    const options = within(await runList()).getAllByRole("option");
    expect(options).toHaveLength(3);
    // The picked run (#1) moved down to the third row and is still the one open.
    expect(options[2]).toHaveAttribute("aria-selected", "true");
    expect(options[0]).toHaveAttribute("aria-selected", "false");
    expect(within(await detail()).getByRole("heading", { name: /^Dry run #1/ })).toBeInTheDocument();
  });
});

describe("inspector: empty states", () => {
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
