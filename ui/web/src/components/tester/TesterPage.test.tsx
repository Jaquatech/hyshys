import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TesterPage } from "@/pages/TesterPage";
import { SAMPLE_TEXT } from "@/lib/tester";
import type { TestResponse } from "@/lib/types";

const EMAIL = "jan.virtanen@example.fi";
const EMAIL_START = SAMPLE_TEXT.indexOf(EMAIL); // the sample has only ASCII before the email

function testResponse(overrides: Partial<TestResponse> = {}): TestResponse {
  return {
    cleaned: `Hei, I am Jan Virtanen. Please write to <EMAIL_1> or call the office.`,
    matches: [
      {
        rule_name: "Email",
        label: "EMAIL",
        placeholder: "<EMAIL_1>",
        start: EMAIL_START,
        end: EMAIL_START + EMAIL.length,
        value: EMAIL,
      },
    ],
    rules: [
      { name: "Email", label: "EMAIL", candidates: 3, matches: 1, micros: 42 },
      { name: "Unused", label: "X", candidates: 0, matches: 0, micros: 1 },
    ],
    errors: [],
    total_micros: 1234,
    ...overrides,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

// Only the calls to /api/test, with their JSON bodies.
function testCalls(fetchMock: { mock: { calls: unknown[][] } }): { url: string; body: Record<string, unknown> }[] {
  return fetchMock.mock.calls
    .filter(([url]) => url === "/api/test")
    .map(([url, init]) => ({
      url: url as string,
      body: JSON.parse(String((init as RequestInit).body)) as Record<string, unknown>,
    }));
}

// Answers /api/rules with an empty list and /api/test with `handler`.
function installFetch(handler: (url: string, init?: RequestInit) => Promise<Response> | Response) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/rules") return json([]);
    return handler(url, init);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

// Advances the fake debounce timer past the 300 ms delay.
function passDebounce() {
  act(() => {
    vi.advanceTimersByTime(300);
  });
}

beforeEach(() => {
  // Only the debounce timer is faked. shouldAdvanceTime moves the fake clock with real time, so
  // testing-library's waitFor/findBy (which use setTimeout) still finish without manual advancing.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  // Radix Switch measures its control; jsdom has no ResizeObserver.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("TesterPage", () => {
  it("sends only the text after the debounce and shows the cleaned text and a match row", async () => {
    const fetchMock = installFetch(async () => json(testResponse()));
    render(<TesterPage />);

    expect(testCalls(fetchMock)).toHaveLength(0);
    passDebounce();

    expect(testCalls(fetchMock)).toEqual([{ url: "/api/test", body: { text: SAMPLE_TEXT } }]);
    expect(await screen.findByText("<EMAIL_1>", { selector: "span" })).toBeInTheDocument();
    expect(await screen.findByText(EMAIL, { selector: "td" })).toBeInTheDocument();
    expect(screen.getByText("1.23 ms")).toBeInTheDocument();
  });

  it("sends the draft rules with include_saved false, and labels are coerced as you type", async () => {
    const fetchMock = installFetch(async () => json(testResponse({ matches: [], cleaned: SAMPLE_TEXT })));
    render(<TesterPage />);

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Try a rule" }), { button: 0, ctrlKey: false });
    fireEvent.change(screen.getByLabelText("Name 1"), { target: { value: "Secret" } });
    fireEvent.change(screen.getByLabelText("Pattern 1"), { target: { value: "secret\\d+" } });
    fireEvent.change(screen.getByLabelText("Label 1"), { target: { value: "my label!" } });

    expect(screen.getByLabelText("Label 1")).toHaveValue("MY_LABEL");

    passDebounce();

    expect(testCalls(fetchMock).at(-1)?.body).toEqual({
      text: SAMPLE_TEXT,
      rules: [{ name: "Secret", kind: "regex", pattern: "secret\\d+", label: "MY_LABEL" }],
      include_saved: false,
    });
  });

  it("sets include_saved to true when the switch is turned on", () => {
    const fetchMock = installFetch(async () => json(testResponse()));
    render(<TesterPage />);

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Try a rule" }), { button: 0, ctrlKey: false });
    fireEvent.click(screen.getByRole("switch", { name: "Also run saved rules" }));
    passDebounce();

    expect(testCalls(fetchMock).at(-1)?.body).toMatchObject({ include_saved: true });
  });

  it("shows compile errors from the engine", async () => {
    installFetch(async () => json(testResponse({ errors: ["rule Broken: invalid pattern"] })));
    render(<TesterPage />);

    passDebounce();

    expect(await screen.findByText("rule Broken: invalid pattern")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("rule Broken: invalid pattern");
  });

  it("shows the friendly message when the proxy is not running (502)", async () => {
    installFetch(async () => json({ error: "upstream down" }, 502));
    render(<TesterPage />);

    passDebounce();

    expect(await screen.findByText("Debug listener not reachable, is the proxy running?")).toBeInTheDocument();
    expect(screen.queryByText("upstream down")).not.toBeInTheDocument();
  });

  it("sends nothing and shows a hint for empty text", () => {
    const fetchMock = installFetch(async () => json(testResponse()));
    render(<TesterPage />);

    fireEvent.change(screen.getByLabelText("Test text"), { target: { value: "   " } });
    passDebounce();

    expect(testCalls(fetchMock)).toHaveLength(0);
    expect(screen.getByText("Type or paste some text to see what the rules match.")).toBeInTheDocument();
  });

  it("does not run the rules when the text is over the byte limit", () => {
    const fetchMock = installFetch(async () => json(testResponse()));
    render(<TesterPage />);

    fireEvent.change(screen.getByLabelText("Test text"), { target: { value: "x".repeat(100_001) } });
    passDebounce();

    expect(testCalls(fetchMock)).toHaveLength(0);
    expect(screen.getByRole("alert")).toHaveTextContent("over 100000 bytes");
  });

  it("ignores a stale response that arrives after a newer one", async () => {
    vi.useRealTimers();
    const pending: ((res: Response) => void)[] = [];
    installFetch(() => new Promise<Response>((resolve) => pending.push(resolve)));
    render(<TesterPage />);

    await waitFor(() => expect(pending).toHaveLength(1));
    fireEvent.change(screen.getByLabelText("Test text"), { target: { value: "second text" } });
    await waitFor(() => expect(pending).toHaveLength(2));

    await act(async () => {
      pending[1](json(testResponse({ cleaned: "second answer" })));
    });
    expect(await screen.findByText("second answer", { selector: "pre span" })).toBeInTheDocument();

    await act(async () => {
      pending[0](json(testResponse({ cleaned: "first answer" })));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.queryByText("first answer")).not.toBeInTheDocument();
    expect(screen.getByText("second answer", { selector: "pre span" })).toBeInTheDocument();
  });
});
