import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { debugUrls, locationSearch, renderDebugPage, stubApi } from "./debug-test-helpers";
import { sqliteUtc } from "./filters";

afterEach(() => {
  vi.unstubAllGlobals();
});

const options = { clients: ["claude-code", "codex"], models: ["claude-sonnet", "gpt-4o"], upstreams: [] };

// The newest GET /api/debug call.
function lastUrl(fetchMock: { mock: { calls: unknown[][] } }): URL {
  const urls = debugUrls(fetchMock);
  return urls[urls.length - 1];
}

// How old the "since" bound is, in ms.
function sinceAgeMs(url: URL): number {
  const since = url.searchParams.get("since") ?? "";
  return Date.now() - Date.parse(`${since.replace(" ", "T")}Z`);
}

describe("debug filters: selects and options", () => {
  it("fills the client and model selects from /api/filters", async () => {
    stubApi({ filters: options });
    renderDebugPage();

    const client = screen.getByLabelText("Client");
    expect(await within(client).findByRole("option", { name: "codex" })).toBeInTheDocument();
    expect(within(client).getByRole("option", { name: "All" })).toBeInTheDocument();
    expect(within(screen.getByLabelText("Model")).getByRole("option", { name: "gpt-4o" })).toBeInTheDocument();
  });

  it("sends the chosen client and model, and keeps both in the URL", async () => {
    const fetchMock = stubApi({ filters: options });
    const { container } = renderDebugPage();
    await screen.findByRole("option", { name: "codex" });

    fireEvent.change(screen.getByLabelText("Client"), { target: { value: "codex" } });
    await waitFor(() => expect(lastUrl(fetchMock).searchParams.get("client")).toBe("codex"));
    expect(locationSearch(container)).toBe("?client=codex");

    fireEvent.change(screen.getByLabelText("Model"), { target: { value: "gpt-4o" } });
    await waitFor(() => expect(lastUrl(fetchMock).searchParams.get("model")).toBe("gpt-4o"));
    expect(lastUrl(fetchMock).searchParams.get("client")).toBe("codex");
  });
});

describe("debug filters: time range", () => {
  it("the last hour and the last 7 days send since as that far back", async () => {
    const fetchMock = stubApi({ filters: options });
    renderDebugPage();
    await screen.findByRole("option", { name: "codex" });

    fireEvent.change(screen.getByLabelText("Time range"), { target: { value: "hour" } });
    await waitFor(() => expect(Math.abs(sinceAgeMs(lastUrl(fetchMock)) - 60 * 60_000)).toBeLessThan(60_000));
    expect(lastUrl(fetchMock).searchParams.has("until")).toBe(false);

    fireEvent.change(screen.getByLabelText("Time range"), { target: { value: "week" } });
    await waitFor(() =>
      expect(Math.abs(sinceAgeMs(lastUrl(fetchMock)) - 7 * 24 * 60 * 60_000)).toBeLessThan(60_000),
    );
  });

  it("custom range shows two local time inputs and sends them as UTC since and until", async () => {
    const fetchMock = stubApi({ filters: options });
    const { container } = renderDebugPage();
    await screen.findByRole("option", { name: "codex" });

    fireEvent.change(screen.getByLabelText("Time range"), { target: { value: "custom" } });
    fireEvent.change(screen.getByLabelText("From (local)"), { target: { value: "2026-11-23T10:00" } });
    fireEvent.change(screen.getByLabelText("To (local)"), { target: { value: "2026-11-23T12:30" } });

    const since = sqliteUtc(new Date("2026-11-23T10:00").getTime());
    const until = sqliteUtc(new Date("2026-11-23T12:30").getTime());
    await waitFor(() => expect(lastUrl(fetchMock).searchParams.get("until")).toBe(until));
    expect(lastUrl(fetchMock).searchParams.get("since")).toBe(since);
    expect(locationSearch(container)).toContain("range=custom");
    expect(locationSearch(container)).toContain("from=2026-11-23T10%3A00");
  });
});

describe("debug filters: matches and search", () => {
  it("'Only with matches' sends matches=1", async () => {
    const fetchMock = stubApi({ filters: options });
    renderDebugPage();
    await screen.findByRole("option", { name: "codex" });

    fireEvent.click(screen.getByRole("switch", { name: "Only with matches" }));

    await waitFor(() => expect(lastUrl(fetchMock).searchParams.get("matches")).toBe("1"));
  });

  it("search text is sent as q once typing has stopped for 300 ms", async () => {
    const fetchMock = stubApi({ filters: options });
    renderDebugPage();
    await screen.findByRole("option", { name: "codex" });
    const search = screen.getByRole("searchbox", { name: "Search payloads" });

    fireEvent.change(search, { target: { value: "anna" } });
    // Not yet: the value waits for the debounce.
    expect(debugUrls(fetchMock).some((u) => u.searchParams.has("q"))).toBe(false);

    await waitFor(() => expect(lastUrl(fetchMock).searchParams.get("q")).toBe("anna"));
  });

  it("search text is limited to 100 characters", async () => {
    stubApi({ filters: options });
    renderDebugPage();
    await screen.findByRole("option", { name: "codex" });

    expect(screen.getByRole("searchbox", { name: "Search payloads" })).toHaveAttribute("maxlength", "100");
  });
});

describe("debug filters: URL state", () => {
  it("restores every filter from the URL on load", async () => {
    const fetchMock = stubApi({ filters: options });
    renderDebugPage("/debug?client=codex&model=gpt-4o&range=week&matches=1&q=anna");

    expect(await screen.findByRole("option", { name: "codex" })).toBeInTheDocument();
    expect(screen.getByLabelText("Client")).toHaveValue("codex");
    expect(screen.getByLabelText("Model")).toHaveValue("gpt-4o");
    expect(screen.getByLabelText("Time range")).toHaveValue("week");
    expect(screen.getByRole("switch", { name: "Only with matches" })).toBeChecked();
    expect(screen.getByRole("searchbox", { name: "Search payloads" })).toHaveValue("anna");

    await waitFor(() => expect(debugUrls(fetchMock).length).toBeGreaterThan(0));
    const first = debugUrls(fetchMock)[0];
    expect(first.searchParams.get("client")).toBe("codex");
    expect(first.searchParams.get("model")).toBe("gpt-4o");
    expect(first.searchParams.get("matches")).toBe("1");
    expect(first.searchParams.get("q")).toBe("anna");
    expect(Math.abs(sinceAgeMs(first) - 7 * 24 * 60 * 60_000)).toBeLessThan(60_000);
  });

  it("Reset clears every filter and the URL", async () => {
    stubApi({ filters: options });
    const { container } = renderDebugPage("/debug?client=codex&matches=1&q=anna");
    await screen.findByRole("option", { name: "codex" });

    fireEvent.click(screen.getByRole("button", { name: "Reset" }));

    await waitFor(() => expect(locationSearch(container)).toBe(""));
    expect(screen.getByLabelText("Client")).toHaveValue("");
    expect(screen.getByRole("switch", { name: "Only with matches" })).not.toBeChecked();
    expect(screen.getByRole("searchbox", { name: "Search payloads" })).toHaveValue("");
  });

  it("Reset filters after an empty search clears the box and does not send the old search again", async () => {
    const fetchMock = stubApi({ filters: options });
    const { container } = renderDebugPage("/debug?q=zzz");
    await screen.findByText("No runs match these filters.");
    const before = debugUrls(fetchMock).length;

    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole("button", { name: "Reset filters" }));
      await act(() => vi.advanceTimersByTimeAsync(400));
    } finally {
      vi.useRealTimers();
    }

    expect(locationSearch(container)).toBe("");
    expect(screen.getByRole("searchbox", { name: "Search payloads" })).toHaveValue("");
    expect(debugUrls(fetchMock).slice(before).some((u) => u.searchParams.has("q"))).toBe(false);
  });
});
