import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TesterPage } from "@/pages/TesterPage";
import { CLEANED_BOX_HEIGHT } from "@/components/tester/CleanedOutput";
import { CANDIDATES_CELL } from "@/components/tester/MatchesTable";
import type { BuiltinRule, TesterRequest, TesterResponse } from "@/lib/api-tester";
import { SAMPLE_TEXT } from "@/lib/tester";
import type { Rule } from "@/lib/types";

const EMAIL = "jan.virtanen@example.fi";
const EMAIL_START = SAMPLE_TEXT.indexOf(EMAIL); // the sample has only ASCII before the email
const EMAIL_PATTERN = "[a-z0-9._%+-]+@[a-z0-9.-]+";

// Listed out of engine order on purpose: the page must send keyword, regex, then built-ins.
const RULES: Rule[] = [
  { id: 4, name: "IPv4", kind: "builtin", pattern: "ipv4", label: "IP", enabled: false },
  { id: 1, name: "Email", kind: "builtin", pattern: "email", label: "EMAIL", enabled: true },
  { id: 3, name: "Ticket", kind: "regex", pattern: "TCK-\\d+", label: "TICKET", enabled: true },
  { id: 2, name: "Secret word", kind: "keyword", pattern: "secret", label: "SECRET", enabled: true },
  { id: 5, name: "IBAN", kind: "builtin", pattern: "iban", label: "IBAN", enabled: true },
];

const BUILTINS: BuiltinRule[] = [
  { name: "email", label: "EMAIL", pattern: EMAIL_PATTERN, validated: false },
  { name: "iban", label: "IBAN", pattern: "[A-Z]{2}[0-9]{2}[A-Z0-9 ]{11,30}", validated: true },
  { name: "ipv4", label: "IP", pattern: "(?:[0-9]{1,3}\\.){3}[0-9]{1,3}", validated: false },
];

// Engine order of the four rules that are on by default (IPv4 is disabled).
const DEFAULT_RULE_NAMES = ["Secret word", "Ticket", "Email", "IBAN"];

function testResponse(overrides: Partial<TesterResponse> = {}): TesterResponse {
  return {
    cleaned: "Hei, I am Jan Virtanen. Please write to <EMAIL_1> or call the office.",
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
      { name: "Secret word", label: "SECRET", candidates: 0, matches: 0, micros: 0, nanos: 300 },
      { name: "Email", label: "EMAIL", candidates: 3, matches: 1, micros: 42, nanos: 42_000 },
      { name: "Ticket", label: "TICKET", candidates: 2, matches: 0, micros: 5, nanos: 5_000 },
      { name: "IBAN", label: "IBAN", candidates: 0, matches: 0, micros: 0, nanos: 0 },
    ],
    errors: [],
    total_micros: 1234,
    total_nanos: 1_234_567,
    ...overrides,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

type Handler = (url: string, init?: RequestInit) => Promise<Response> | Response;

// Router keyed on method and path. Only POST /api/test is answered by `onTest`.
function installFetch(onTest: Handler = () => json(testResponse())) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    if (key === "GET /api/rules") return json(RULES);
    if (key === "GET /api/rules/builtin") return json(BUILTINS);
    if (key === "POST /api/test") return onTest(url, init);
    return json({ error: `unexpected ${key}` }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

// Request bodies sent to POST /api/test, in order.
function testBodies(fetchMock: { mock: { calls: unknown[][] } }): TesterRequest[] {
  return fetchMock.mock.calls
    .filter(([url, init]) => url === "/api/test" && (init as RequestInit | undefined)?.method === "POST")
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)) as TesterRequest);
}

function ruleNames(body: TesterRequest | undefined): string[] {
  return body?.rules.map((r) => r.name) ?? [];
}

// Renders the page with "Run automatically" off, and waits for the saved rules to load.
async function renderManual() {
  render(<TesterPage />);
  fireEvent.click(screen.getByRole("switch", { name: "Run automatically" }));
  // The rule rows render once the saved rules have loaded.
  await screen.findByRole("checkbox", { name: "Select Email" });
  // The master checkbox is enabled only once the selection has been set from the loaded rules.
  await waitFor(() => expect(screen.getByRole("checkbox", { name: "Select all rules" })).toBeEnabled());
}

function clickRun() {
  fireEvent.click(screen.getByRole("button", { name: "Run rules" }));
}

beforeEach(() => {
  sessionStorage.clear();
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
  sessionStorage.clear();
});

describe("TesterPage layout", () => {
  it("shows the rules, text, highlight and matches panels with the run controls", async () => {
    installFetch();
    await renderManual();

    expect(screen.getByText("Rules")).toBeInTheDocument();
    expect(screen.getByText("Test text")).toBeInTheDocument();
    expect(screen.getByText("Highlighted")).toBeInTheDocument();
    expect(screen.getByText("Matches")).toBeInTheDocument();
    expect(screen.getByText("Cleaned output")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run rules" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Load sample" })).toHaveAttribute(
      "title",
      "Replace the text with the sample",
    );
  });

  it("Load sample replaces the text with the sample", async () => {
    installFetch();
    await renderManual();

    fireEvent.change(screen.getByLabelText("Test text"), { target: { value: "something else" } });
    expect(screen.getByLabelText("Test text")).toHaveValue("something else");

    fireEvent.click(screen.getByRole("button", { name: "Load sample" }));
    expect(screen.getByLabelText("Test text")).toHaveValue(SAMPLE_TEXT);
  });

  it("runs automatically after the debounce when the switch is on", async () => {
    const fetchMock = installFetch();
    render(<TesterPage />);

    await waitFor(() => expect(testBodies(fetchMock)).toHaveLength(1), { timeout: 3000 });
    expect(ruleNames(testBodies(fetchMock)[0])).toEqual(DEFAULT_RULE_NAMES);
    expect(await screen.findByText("1.23 ms")).toBeInTheDocument();
  });
});

describe("saved rules selection", () => {
  it("master checkbox selects and clears all rules, with the counter and indeterminate state", async () => {
    installFetch();
    await renderManual();

    const master = screen.getByRole("checkbox", { name: "Select all rules" }) as HTMLInputElement;
    // indeterminate is set by an effect after the DOM shows the selection, so wait for it.
    await waitFor(() => expect(master.indeterminate).toBe(true));
    expect(screen.getByText("4 of 5 selected")).toBeInTheDocument();
    expect(master.checked).toBe(false);

    fireEvent.click(master);
    await waitFor(() => expect(screen.getByText("5 of 5 selected")).toBeInTheDocument());
    await waitFor(() => expect(master.checked).toBe(true));
    await waitFor(() => expect(master.indeterminate).toBe(false));

    fireEvent.click(master);
    await waitFor(() => expect(screen.getByText("0 of 5 selected")).toBeInTheDocument());
    await waitFor(() => expect(master.checked).toBe(false));
    await waitFor(() => expect(master.indeterminate).toBe(false));
  });

  it("sends the selected rules in engine order, built-ins as kind builtin", async () => {
    const fetchMock = installFetch();
    await renderManual();

    clickRun();
    await waitFor(() => expect(testBodies(fetchMock)).toHaveLength(1));
    expect(ruleNames(testBodies(fetchMock)[0])).toEqual(DEFAULT_RULE_NAMES);
    expect(testBodies(fetchMock)[0]).not.toHaveProperty("include_saved");
    expect(testBodies(fetchMock)[0].rules.find((r) => r.name === "Email")).toEqual({
      name: "Email",
      kind: "builtin",
      pattern: "email",
      label: "EMAIL",
    });
  });

  it("drops an unchecked rule from the next request", async () => {
    const fetchMock = installFetch();
    await renderManual();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Ticket" }));
    clickRun();

    await waitFor(() => expect(testBodies(fetchMock)).toHaveLength(1));
    expect(ruleNames(testBodies(fetchMock)[0])).toEqual(["Secret word", "Email", "IBAN"]);
    expect(screen.getByText("3 of 5 selected")).toBeInTheDocument();
  });

  it("does not call the engine and says so when nothing is selected", async () => {
    const fetchMock = installFetch();
    await renderManual();

    const master = screen.getByRole("checkbox", { name: "Select all rules" });
    fireEvent.click(master); // all
    fireEvent.click(master); // none

    expect(screen.getByRole("button", { name: "Run rules" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Select at least one rule");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(testBodies(fetchMock)).toHaveLength(0);
  });

  it("remembers the selection for the session", async () => {
    sessionStorage.setItem("hyshys.tester.selection", JSON.stringify([2]));
    installFetch();
    await renderManual();

    expect(screen.getByText("1 of 5 selected")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Select Secret word" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Select Email" })).not.toBeChecked();
  });
});

describe("running", () => {
  it("Run rules sends the request even with auto-run off", async () => {
    const fetchMock = installFetch();
    await renderManual();

    expect(testBodies(fetchMock)).toHaveLength(0);
    clickRun();
    await waitFor(() => expect(testBodies(fetchMock)).toHaveLength(1));
  });

  it("puts the draft rules first, then the saved rules", async () => {
    const fetchMock = installFetch();
    await renderManual();

    fireEvent.click(screen.getByRole("button", { name: /Draft rules/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add rule" }));
    fireEvent.change(screen.getByLabelText("Name 1"), { target: { value: "Mine" } });
    fireEvent.change(screen.getByLabelText("Pattern 1"), { target: { value: "abc\\d" } });
    fireEvent.change(screen.getByLabelText("Label 1"), { target: { value: "my label!" } });
    expect(screen.getByLabelText("Label 1")).toHaveValue("MY_LABEL");

    clickRun();
    await waitFor(() => expect(testBodies(fetchMock)).toHaveLength(1));
    expect(testBodies(fetchMock)[0].rules[0]).toEqual({
      name: "Mine",
      kind: "regex",
      pattern: "abc\\d",
      label: "MY_LABEL",
    });
    expect(ruleNames(testBodies(fetchMock)[0]).slice(1)).toEqual(DEFAULT_RULE_NAMES);
  });

  it("ignores a stale answer that arrives after a newer run", async () => {
    const pending: ((res: Response) => void)[] = [];
    installFetch(() => new Promise<Response>((resolve) => pending.push(resolve)));
    await renderManual();

    clickRun();
    await waitFor(() => expect(pending).toHaveLength(1));
    fireEvent.change(screen.getByLabelText("Test text"), { target: { value: "second text" } });
    clickRun();
    await waitFor(() => expect(pending).toHaveLength(2));

    await act(async () => {
      pending[1](json(testResponse({ cleaned: "second answer", matches: [] })));
    });
    expect(await screen.findByText("second answer")).toBeInTheDocument();

    await act(async () => {
      pending[0](json(testResponse({ cleaned: "first answer", matches: [] })));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.queryByText("first answer")).not.toBeInTheDocument();
    expect(screen.getByText("second answer")).toBeInTheDocument();
  });

  it("shows the friendly message when the proxy is not running (502)", async () => {
    installFetch(() => json({ error: "upstream down" }, 502));
    await renderManual();

    clickRun();

    expect(await screen.findByRole("alert")).toHaveTextContent("Debug listener not reachable, is the proxy running?");
    expect(screen.queryByText("upstream down")).not.toBeInTheDocument();
  });

  it("shows compile errors from the engine as an alert", async () => {
    installFetch(() => json(testResponse({ errors: ["rule Broken: invalid pattern"] })));
    await renderManual();

    clickRun();

    expect(await screen.findByRole("alert")).toHaveTextContent("rule Broken: invalid pattern");
  });

  it("does not run when the text is over the byte limit", async () => {
    const fetchMock = installFetch();
    await renderManual();

    fireEvent.change(screen.getByLabelText("Test text"), { target: { value: "x".repeat(100_001) } });
    expect(screen.getByRole("button", { name: "Run rules" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("over 100000 bytes");
    expect(testBodies(fetchMock)).toHaveLength(0);
  });
});

describe("rule dialog", () => {
  it("opens from the rule name and shows the built-in regex", async () => {
    installFetch();
    await renderManual();

    fireEvent.click(screen.getByRole("button", { name: "Email" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(EMAIL_PATTERN)).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "Open in Rules" })).toHaveAttribute("href", "/rules?rule=1");
    expect(within(dialog).queryByText("Validated by checksum/date logic.")).not.toBeInTheDocument();
  });

  it("says a built-in is validated by checksum or date logic", async () => {
    installFetch();
    await renderManual();

    fireEvent.click(screen.getByRole("button", { name: "IBAN" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Validated by checksum/date logic.")).toBeInTheDocument();
  });

  it("closes", async () => {
    installFetch();
    await renderManual();

    fireEvent.click(screen.getByRole("button", { name: "Email" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});

describe("matches table", () => {
  it("lists rules with hits first, expands their matches and hides rules without hits by default", async () => {
    installFetch(() =>
      json(
        testResponse({
          rules: [
            { name: "Secret word", label: "SECRET", candidates: 0, matches: 0, micros: 0, nanos: 300 },
            { name: "Ticket", label: "TICKET", candidates: 2, matches: 2, micros: 5, nanos: 5_000 },
            { name: "Email", label: "EMAIL", candidates: 3, matches: 1, micros: 42, nanos: 42_000 },
          ],
        }),
      ),
    );
    await renderManual();
    clickRun();

    const table = await screen.findByRole("table");
    expect(within(table).getAllByRole("button", { name: /^Collapse / }).map((b) => b.getAttribute("aria-label"))).toEqual([
      "Collapse Ticket",
      "Collapse Email",
    ]);
    expect(within(table).getByText("42.0 µs")).toBeInTheDocument();
    expect(within(table).queryByText("Secret word")).not.toBeInTheDocument();
    expect(within(table).getByText("<EMAIL_1>")).toBeInTheDocument();
    expect(within(table).getByText(EMAIL)).toBeInTheDocument();

    fireEvent.click(within(table).getByRole("button", { name: "Collapse Email" }));
    expect(within(table).queryByText(EMAIL)).not.toBeInTheDocument();
    expect(within(table).getByRole("button", { name: "Expand Email" })).toHaveAttribute("aria-expanded", "false");
  });

  it("shows rules without hits, muted, when the toggle is on", async () => {
    installFetch();
    await renderManual();
    clickRun();

    const table = await screen.findByRole("table");
    expect(within(table).queryByText("IBAN")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("switch", { name: "Show rules without hits" }));

    expect(within(table).getByText("IBAN", { selector: "span" })).toBeInTheDocument();
    expect(within(table).getByText("Secret word")).toBeInTheDocument();
    expect(within(table).getByText("Ticket").closest("tr")).toHaveClass("text-muted-foreground");
  });

  it("shows the engine time from total_nanos", async () => {
    installFetch();
    await renderManual();
    clickRun();

    expect(await screen.findByText("1.23 ms")).toBeInTheDocument();
    expect(screen.getByText("Engine time")).toBeInTheDocument();
  });
});

describe("full-height layout", () => {
  it("fills the height from lg up, with the columns taking the rest above a 420px minimum", async () => {
    installFetch();
    await renderManual();

    expect(screen.getByTestId("tester-root")).toHaveClass("flex-1", "min-h-0", "lg:h-full");
    const columns = screen.getByTestId("tester-columns");
    expect(columns).toHaveClass("lg:flex-1", "lg:min-h-[420px]", "lg:grid-rows-[minmax(0,1fr)]");
    expect(columns).not.toHaveClass("lg:h-[560px]");
  });

  it("gives the cleaned output a fixed six-row box at lg, and the box scrolls", async () => {
    installFetch();
    await renderManual();
    clickRun();

    const box = await waitFor(() => {
      const found = Array.from(document.querySelectorAll("pre")).find((p) => p.textContent?.includes("<EMAIL_1>"));
      if (found === undefined) throw new Error("cleaned output not rendered yet");
      return found;
    });
    expect(box).toHaveClass(CLEANED_BOX_HEIGHT);
    expect(CLEANED_BOX_HEIGHT).toBe("lg:h-[calc(6lh+1.5rem)]");
    expect(box).toHaveClass("overflow-auto");
    expect(screen.getByText("Engine time")).toBeInTheDocument();
  });
});

describe("matches table fit", () => {
  it("is a fixed-layout table with no horizontal scroll wrapper", async () => {
    installFetch();
    await renderManual();
    clickRun();

    const table = await screen.findByRole("table");
    expect(table).toHaveClass("table-fixed");
    expect(table.closest(".overflow-x-auto")).toBeNull();
    expect(table.parentElement?.className).not.toContain("overflow-x-auto");
  });

  it("keeps the Candidates column by default, hidden only below 380px of panel width", async () => {
    installFetch();
    await renderManual();
    clickRun();

    const table = await screen.findByRole("table");
    const header = within(table).getByRole("columnheader", { name: "Cand." });
    expect(header).toHaveClass(...CANDIDATES_CELL.split(" "));
    expect(CANDIDATES_CELL).toBe("hidden @min-[380px]:table-cell");
    expect(within(table).getByRole("columnheader", { name: "Hits" })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "Time" })).toBeInTheDocument();
  });

  it("truncates long rule names and gives the full name as a title", async () => {
    const long = "Customer account number and branch code for the Helsinki office region";
    installFetch(() =>
      json(
        testResponse({
          rules: [{ name: long, label: "ACCOUNT", candidates: 4, matches: 2, micros: 9, nanos: 9_000 }],
          matches: [],
        }),
      ),
    );
    await renderManual();
    clickRun();

    const table = await screen.findByRole("table");
    const name = within(table).getByTitle(long);
    expect(name).toHaveClass("truncate", "min-w-0");
    expect(name).toHaveTextContent(long);
  });
});
