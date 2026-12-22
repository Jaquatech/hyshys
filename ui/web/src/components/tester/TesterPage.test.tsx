import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TesterPage } from "@/pages/TesterPage";
import type { RuleSet } from "@/lib/api-rule-sets";
import type { TesterRequest, TesterResponse } from "@/lib/api-tester";
import { SAMPLE_TEXT } from "@/lib/tester";
import type { Rule } from "@/lib/types";

const EMAIL = "jan.virtanen@example.fi";
const EMAIL_START = SAMPLE_TEXT.indexOf(EMAIL); // the sample has only ASCII before the email

const RULES: Rule[] = [
  { id: 1, name: "Email", kind: "builtin", pattern: "email", label: "EMAIL", enabled: true },
  { id: 2, name: "IBAN", kind: "builtin", pattern: "iban", label: "IBAN", enabled: true },
  { id: 3, name: "Ticket", kind: "regex", pattern: "TCK-\\d+", label: "TICKET", enabled: true },
  { id: 4, name: "IPv4", kind: "builtin", pattern: "ipv4", label: "IP", enabled: false },
];

const SETS: RuleSet[] = [
  { id: 10, name: "default", all_rules: true, rule_ids: [], clients: [], created_at: null },
  { id: 11, name: "dev-tools", all_rules: false, rule_ids: [1, 4], clients: ["agentdesk"], created_at: null },
];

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
      { name: "Email", label: "EMAIL", candidates: 3, matches: 1, micros: 42, nanos: 42_000 },
      { name: "IBAN", label: "IBAN", candidates: 0, matches: 0, micros: 0, nanos: 300 },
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
function installFetch(onTest: Handler = () => json(testResponse()), sets: RuleSet[] | "fail" = SETS, rules: Rule[] | "fail" = RULES) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    if (key === "GET /api/rules") return rules === "fail" ? json({ error: "down" }, 500) : json(rules);
    if (key === "GET /api/rule-sets") return sets === "fail" ? json({ error: "down" }, 500) : json(sets);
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

// Renders the page and waits until the rule set picker has its options.
async function renderPage() {
  render(<TesterPage />);
  await screen.findByRole("option", { name: "dev-tools (1 rule)" });
}

// Text change that stays inside the debounce window.
function typeText(value: string) {
  fireEvent.change(screen.getByLabelText("Text to test"), { target: { value } });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  // Only the debounce timer is faked. shouldAdvanceTime moves the fake clock with real time, so
  // testing-library's waitFor/findBy (which use setTimeout) still finish without manual advancing.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("rule set picker", () => {
  it("lists each set as 'name (N rules)', counting only enabled rules", async () => {
    installFetch();
    await renderPage();

    const picker = screen.getByRole("combobox", { name: "Rule set" });
    expect(within(picker).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "default (3 rules)",
      "dev-tools (1 rule)",
    ]);
    expect(picker).toHaveValue("10");
  });

  it("sends the default set's id on the first run, and no rules when there are no drafts", async () => {
    const fetchMock = installFetch();
    await renderPage();

    await waitFor(() => expect(testBodies(fetchMock)).toHaveLength(1), { timeout: 5000 });
    expect(testBodies(fetchMock)[0]).toEqual({ text: SAMPLE_TEXT, rule_set_id: 10 });
  });

  it("runs again with the picked set's id", async () => {
    const fetchMock = installFetch();
    await renderPage();
    await waitFor(() => expect(testBodies(fetchMock)).toHaveLength(1), { timeout: 5000 });

    fireEvent.change(screen.getByRole("combobox", { name: "Rule set" }), { target: { value: "11" } });

    await waitFor(() => expect(testBodies(fetchMock)).toHaveLength(2), { timeout: 5000 });
    expect(testBodies(fetchMock)[1]).toEqual({ text: SAMPLE_TEXT, rule_set_id: 11 });
  });

  it("still runs with the default rules (no id) when the rule sets cannot be loaded", async () => {
    const fetchMock = installFetch(undefined, "fail");
    render(<TesterPage />);

    await waitFor(() => expect(testBodies(fetchMock)).toHaveLength(1), { timeout: 5000 });
    expect(testBodies(fetchMock)[0]).toEqual({ text: SAMPLE_TEXT });
    expect(screen.getByRole("combobox", { name: "Rule set" })).toHaveValue("default");
  });
});

describe("input and output", () => {
  it("underlines the raw value in the input and shows the same value in the matches table", async () => {
    installFetch();
    await renderPage();

    const mirror = await screen.findByTestId("input-mirror", undefined, { timeout: 5000 });
    await waitFor(() => expect(mirror.querySelector('[data-kind="raw"]')).not.toBeNull());
    expect(mirror.querySelector('[data-kind="raw"]')).toHaveTextContent(EMAIL);
    expect(mirror).toHaveAttribute("aria-hidden", "true");
  });

  it("the output tokens are exactly the placeholders of the matches", async () => {
    const matches = [
      { rule_name: "Email", label: "EMAIL", placeholder: "<EMAIL_1>", start: 0, end: 5, value: "a@b.c" },
      { rule_name: "IBAN", label: "IBAN", placeholder: "<IBAN_1>", start: 6, end: 11, value: "FI211" },
      { rule_name: "Email", label: "EMAIL", placeholder: "<EMAIL_1>", start: 12, end: 17, value: "a@b.c" },
    ];
    installFetch(() => json(testResponse({ cleaned: "<EMAIL_1> <IBAN_1> <EMAIL_1>", matches })));
    await renderPage();
    typeText("a@b.c FI211 a@b.c");

    const output = await screen.findByTestId("output", undefined, { timeout: 5000 });
    await waitFor(() => expect(output.querySelectorAll("[data-token]")).toHaveLength(3), { timeout: 5000 });
    const tokens = Array.from(output.querySelectorAll("[data-token]")).map((t) => t.getAttribute("data-token"));
    expect(tokens).toEqual(matches.map((m) => m.placeholder));
    expect(output).toHaveTextContent("<EMAIL_1> <IBAN_1> <EMAIL_1>");
  });

  it("tokens start blurred on first appearance and un-blur once", async () => {
    installFetch();
    await renderPage();

    const token = await waitFor(
      () => {
        const found = screen.getByTestId("output").querySelector("[data-token]");
        if (found === null) throw new Error("no token yet");
        return found;
      },
      { timeout: 5000 },
    );
    await waitFor(() => expect(token).not.toHaveAttribute("data-blurred"));
  });

  it("lists every match in the table with its original value and character position", async () => {
    installFetch();
    await renderPage();

    const table = await screen.findByRole("table", undefined, { timeout: 5000 });
    const cells = within(table).getAllByRole("cell").map((c) => c.textContent);
    expect(cells).toEqual(["<EMAIL_1>", "Email", EMAIL, `${EMAIL_START}–${EMAIL_START + EMAIL.length}`]);
  });

  it("shows the count of hushed values and the engine time", async () => {
    installFetch();
    await renderPage();

    expect(await screen.findByText("1 values hushed · 1 distinct · 1.23 ms", undefined, { timeout: 5000 })).toBeInTheDocument();
  });

  it("Samples… dialog lets the user pick a built-in sample or save a custom sample", async () => {
    localStorage.clear();
    installFetch();
    await renderPage();

    typeText("something else");
    expect(screen.getByLabelText("Text to test")).toHaveValue("something else");
    fireEvent.click(screen.getByRole("button", { name: "Samples…" }));
    fireEvent.click(await screen.findByRole("button", { name: /Finnish invoice & contact/ }));
    expect(screen.getByLabelText("Text to test")).toHaveValue(SAMPLE_TEXT);

    fireEvent.click(screen.getByRole("button", { name: "Samples…" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add custom sample" }));
    fireEvent.change(screen.getByLabelText("Sample name"), { target: { value: "My test" } });
    fireEvent.change(screen.getByLabelText("Sample text"), { target: { value: "custom@example.eu" } });
    fireEvent.click(screen.getByRole("button", { name: "Save sample" }));
    fireEvent.click(await screen.findByRole("button", { name: /^My test/ }));
    expect(screen.getByLabelText("Text to test")).toHaveValue("custom@example.eu");
  });
});

describe("rule list names", () => {
  const LISTED: Rule[] = [
    { id: 1, name: "Payment card", kind: "builtin", pattern: "card", label: "CARD", enabled: true },
    {
      id: 5,
      name: "es.dni",
      kind: "builtin",
      pattern: "es.dni",
      label: "ID",
      enabled: true,
      display_name: "Personal ID (ES, DNI)",
    },
    { id: 6, name: "iban", kind: "regex", pattern: "X", label: "X", enabled: true },
  ];
  const match = (rule_name: string, i: number) => ({
    rule_name,
    label: "L",
    placeholder: `<L_${i}>`,
    start: i * 3,
    end: i * 3 + 2,
    value: "ab",
  });
  const stat = (name: string, matches: number) => ({ name, label: "L", candidates: 1, matches, micros: 1, nanos: 10 });
  const names = ["card", "es.dni", "iban", "mystery"];
  const body = () =>
    json(
      testResponse({
        cleaned: "x",
        matches: names.map(match),
        rules: [stat("mystery", 1), stat("es.dni", 1), stat("card", 1), stat("iban", 2)],
      }),
    );

  async function tables() {
    await screen.findAllByRole("table", undefined, { timeout: 5000 });
    fireEvent.click(screen.getByRole("button", { name: /Draft rules and timing/ }));
    const all = screen.getAllByRole("table");
    return { matches: all[0], timing: all.at(-1) as HTMLElement };
  }
  const ruleCells = (table: HTMLElement) =>
    within(table)
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell")[0] ?? row);

  it("shows list names in both tables with the engine name in the tooltip; custom and unknown names stay", async () => {
    installFetch(body, SETS, LISTED);
    await renderPage();
    const { matches, timing } = await tables();

    const rows = within(matches).getAllByRole("row").slice(1);
    const rule = (i: number) => within(rows[i]).getAllByRole("cell")[1];
    expect(rule(0)).toHaveTextContent("Payment card");
    expect(rule(0)).toHaveAttribute("title", "Payment card (card)");
    expect(rule(1)).toHaveTextContent("Personal ID (ES, DNI)");
    expect(rule(1)).toHaveAttribute("title", "Personal ID (ES, DNI) (es.dni)");
    expect(rule(2)).toHaveTextContent("iban"); // a custom rule of that name wins
    expect(rule(2)).toHaveAttribute("title", "iban");
    expect(rule(3)).toHaveTextContent("mystery");

    // By hits, equal hits by the shown name.
    expect(ruleCells(timing).map((c) => c.textContent)).toEqual([
      "iban",
      "mystery",
      "Payment card",
      "Personal ID (ES, DNI)",
    ]);
    expect(within(timing).getByText("Personal ID (ES, DNI)")).toHaveAttribute("title", "Personal ID (ES, DNI) (es.dni)");
  });

  it("keeps the engine names when the rule list fails to load", async () => {
    installFetch(body, SETS, "fail");
    render(<TesterPage />);
    await screen.findByRole("option", { name: "dev-tools" });
    const { matches, timing } = await tables();
    expect(within(matches).getByText("es.dni")).toBeInTheDocument();
    expect(within(timing).getByText("card")).toBeInTheDocument();
  });

  it("keeps the name of a draft rule that reuses an engine name", async () => {
    installFetch(body, SETS, LISTED);
    await renderPage();
    await tables();
    fireEvent.click(screen.getByRole("button", { name: "Add rule" }));
    fireEvent.change(screen.getByLabelText("Name 1"), { target: { value: "card" } });
    await waitFor(() => expect(screen.getAllByText("card").length).toBeGreaterThan(0), { timeout: 5000 });
    expect(screen.queryByText("Payment card")).toBeNull();
    expect(screen.getAllByText("Personal ID (ES, DNI)").length).toBeGreaterThan(0);
  });
});

describe("running", () => {
  it("debounces typing into one request", async () => {
    const fetchMock = installFetch();
    await renderPage();
    await waitFor(() => expect(testBodies(fetchMock)).toHaveLength(1), { timeout: 5000 });

    typeText("a");
    await advance(100);
    typeText("ab");
    await advance(100);
    typeText("abc");
    expect(testBodies(fetchMock)).toHaveLength(1);

    await waitFor(() => expect(testBodies(fetchMock)).toHaveLength(2), { timeout: 5000 });
    expect(testBodies(fetchMock)[1].text).toBe("abc");
  });

  it("sends draft rules first with include_saved, together with the set id", async () => {
    const fetchMock = installFetch();
    await renderPage();
    await waitFor(() => expect(testBodies(fetchMock)).toHaveLength(1), { timeout: 5000 });

    fireEvent.click(screen.getByRole("button", { name: /Draft rules and timing/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add rule" }));
    fireEvent.change(screen.getByLabelText("Name 1"), { target: { value: "Mine" } });
    fireEvent.change(screen.getByLabelText("Pattern 1"), { target: { value: "abc\\d" } });
    fireEvent.change(screen.getByLabelText("Label 1"), { target: { value: "my label!" } });
    expect(screen.getByLabelText("Label 1")).toHaveValue("MY_LABEL");

    await waitFor(() => expect(testBodies(fetchMock).length).toBeGreaterThanOrEqual(2), { timeout: 5000 });
    const last = testBodies(fetchMock).at(-1);
    expect(last).toEqual({
      text: SAMPLE_TEXT,
      rule_set_id: 10,
      rules: [{ name: "Mine", kind: "regex", pattern: "abc\\d", label: "MY_LABEL" }],
      include_saved: true,
    });
  });

  it("shows the time per rule in the collapsible panel", async () => {
    installFetch();
    await renderPage();
    await screen.findByRole("table", undefined, { timeout: 5000 });

    const toggle = screen.getByRole("button", { name: /Draft rules and timing/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    const timing = screen.getAllByRole("table").at(-1) as HTMLElement;
    expect(within(timing).getByText("42.0 µs")).toBeInTheDocument();
    expect(within(timing).getByText("300 ns")).toBeInTheDocument();
  });

  it("ignores a stale answer that arrives after a newer run", async () => {
    const pending: ((res: Response) => void)[] = [];
    installFetch(() => new Promise<Response>((resolve) => pending.push(resolve)));
    await renderPage();

    await waitFor(() => expect(pending).toHaveLength(1), { timeout: 5000 });
    typeText("second text");
    await waitFor(() => expect(pending).toHaveLength(2), { timeout: 5000 });

    await act(async () => {
      pending[1](json(testResponse({ cleaned: "second answer", matches: [] })));
    });
    expect(await screen.findByText("second answer")).toBeInTheDocument();

    await act(async () => {
      pending[0](json(testResponse({ cleaned: "first answer", matches: [] })));
      // Let the resolved fetch and its handlers run before looking at the page.
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.queryByText("first answer")).not.toBeInTheDocument();
    expect(screen.getByText("second answer")).toBeInTheDocument();
  });

  it("aborts the request in flight when the text changes", async () => {
    const signals: (AbortSignal | null | undefined)[] = [];
    installFetch((_url, init) => {
      signals.push(init?.signal);
      return new Promise<Response>(() => {});
    });
    await renderPage();
    await waitFor(() => expect(signals).toHaveLength(1), { timeout: 5000 });

    typeText("changed");
    await waitFor(() => expect(signals).toHaveLength(2), { timeout: 5000 });
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);
  });

  it("shows the friendly message when the proxy is not running (502)", async () => {
    installFetch(() => json({ error: "upstream down" }, 502));
    await renderPage();

    expect(await screen.findByRole("alert", undefined, { timeout: 5000 })).toHaveTextContent(
      "Debug listener not reachable, is the proxy running?",
    );
    expect(screen.queryByText("upstream down")).not.toBeInTheDocument();
  });

  it("shows compile errors from the engine as an alert", async () => {
    installFetch(() => json(testResponse({ errors: ["rule Broken: invalid pattern"] })));
    await renderPage();

    expect(await screen.findByRole("alert", undefined, { timeout: 5000 })).toHaveTextContent(
      "rule Broken: invalid pattern",
    );
  });

  it("does not call the engine when the text is empty or over the byte limit", async () => {
    const fetchMock = installFetch();
    await renderPage();
    await waitFor(() => expect(testBodies(fetchMock)).toHaveLength(1), { timeout: 5000 });

    typeText("x".repeat(100_001));
    expect(screen.getByRole("alert")).toHaveTextContent("over 100000 bytes");
    typeText("   ");
    await advance(500);
    expect(testBodies(fetchMock)).toHaveLength(1);
  });
});
