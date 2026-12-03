import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RulesInbox } from "./RulesInbox";
import { stubApi, stubResizeObserver, type Call, type Reply } from "./test-helpers";
import type { Rule } from "@/lib/types";

const rules: Rule[] = [
  { id: 1, name: "Email", kind: "builtin", pattern: "email", label: "EMAIL", enabled: true },
  { id: 2, name: "Card", kind: "builtin", pattern: "card", label: "CARD", enabled: false },
  { id: 9, name: "Project codes", kind: "regex", pattern: "PROJ-\\d{4}", label: "PROJECT", enabled: true },
  { id: 8, name: "Acme", kind: "keyword", pattern: "Acme", label: "CODENAME", enabled: true },
];

const BUILTINS = [
  { name: "email", label: "EMAIL", pattern: "[a-z]+@[a-z]+", validated: false },
  { name: "card", label: "CARD", pattern: "\\b\\d{13,16}\\b", validated: true },
];

// The stub matches the whole URL, query included.
const HITS_ROUTE = "GET /api/rules/hits?hours=24&buckets=12";

// Hits over 24 h in 12 buckets, keyed as the proxy writes them: the engine name for a built-in (`email`), the
// display name for a custom rule. Email 12, Project codes 1, the others none.
const HITS = {
  email: [0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 4, 6],
  "Project codes": [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1],
};

const SETS = [
  { id: 1, name: "default", all_rules: true, rule_ids: [], clients: [], created_at: null },
  { id: 3, name: "Support", all_rules: false, rule_ids: [1, 9], clients: ["web"], created_at: null },
  { id: 4, name: "Ops", all_rules: false, rule_ids: [1], clients: [], created_at: null },
];

const SAMPLE ="Ask Acme about PROJ-1234, or write to jane@example.com.";

const EMPTY_TEST = { cleaned: "", matches: [], rules: [], errors: [], total_micros: 0 };

// Routes every test needs by default. A test adds or replaces routes through `extra`.
function routes(extra: Record<string, (body: unknown) => Reply> = {}): Record<string, (body: unknown) => Reply> {
  return {
    "GET /api/rules": () => ({ status: 200, body: rules }),
    "GET /api/rules/builtin": () => ({ status: 200, body: BUILTINS }),
    "POST /api/test": () => ({ status: 200, body: EMPTY_TEST }),
    ...extra,
  };
}

function renderInbox(path = "/rules") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <RulesInbox />
    </MemoryRouter>,
  );
}

async function list(): Promise<HTMLElement> {
  return screen.findByRole("listbox", { name: "Rule list" });
}

// The visible rule names, in order. The name is the first paragraph of each row.
async function rowNames(): Promise<(string | null | undefined)[]> {
  const options = within(await list()).getAllByRole("option");
  return options.map((option) => option.querySelector("p")?.textContent);
}

function heading(name: string): Promise<HTMLElement> {
  return screen.findByRole("heading", { level: 2, name });
}

function callsOf(calls: Call[], method: string): Call[] {
  return calls.filter((c) => c.method === method);
}

beforeEach(() => {
  stubResizeObserver();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("RulesInbox list", () => {
  it("lists rules grouped by kind, engine order inside a group, and filters them with the chips", async () => {
    stubApi(routes());
    renderInbox();

    expect(await rowNames()).toEqual(["Email", "Card", "Acme", "Project codes"]);
    expect(screen.queryByText("Earlier rules win when matches overlap.")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^(All|Active|Custom|Built-in|Packs|Post|Off)$/ }).map((b) => b.textContent)).toEqual([
      "All",
      "Active",
      "Custom",
      "Built-in",
      "Packs",
      "Post",
      "Off",
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Custom" }));
    expect(await rowNames()).toEqual(["Acme", "Project codes"]);

    fireEvent.click(screen.getByRole("button", { name: "Built-in" }));
    expect(await rowNames()).toEqual(["Email", "Card"]);

    fireEvent.click(screen.getByRole("button", { name: "Off" }));
    expect(await rowNames()).toEqual(["Card"]);

    fireEvent.click(screen.getByRole("button", { name: "Active" }));
    expect(await rowNames()).toEqual(["Email", "Acme", "Project codes"]);
  });

  it("shows the groups with their 24 h hit totals and the placeholder example per rule, with no hit chart", async () => {
    stubApi(routes({ [HITS_ROUTE]: () => ({ status: 200, body: HITS }) }));
    renderInbox();
    await list();

    const people = await screen.findByRole("group", { name: "People and contact" });
    expect(await within(people).findByText("12 hits in 24 h")).toBeInTheDocument();
    expect(within(people).queryByRole("img")).not.toBeInTheDocument();
    expect(within(people).getByText("<EMAIL_1>")).toBeInTheDocument();
    expect((await list()).className).toContain("min-w-0");
    const money = screen.getByRole("group", { name: "Money" });
    expect(within(money).getByText("0 hits in 24 h")).toBeInTheDocument();
    expect(within(money).queryByRole("img")).not.toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Your rules" })).getByText("1 hit in 24 h")).toBeInTheDocument();
  });

  it("keeps a very long rule name inside the list: one shrinkable column, truncated name with a title", async () => {
    const longName = "A very long rule name that would otherwise push the switch and the hit count out of the list ".repeat(3).trim();
    const withLong: Rule[] = [...rules, { id: 20, name: longName, kind: "regex", pattern: "x", label: "LONG", enabled: true }];
    stubApi(routes({ "GET /api/rules": () => ({ status: 200, body: withLong }) }));
    renderInbox();
    const box = await list();

    expect(box).toHaveClass("grid-cols-[minmax(0,1fr)]");
    const groups = within(box).getAllByRole("group");
    expect(groups.length).toBeGreaterThan(0);
    for (const group of groups) expect(group).toHaveClass("grid-cols-[minmax(0,1fr)]");
    const options = within(box).getAllByRole("option");
    for (const option of options) expect(option).toHaveClass("min-w-0");
    const name = within(box).getByText(longName);
    expect(name).toHaveClass("truncate");
    expect(name).toHaveAttribute("title", longName);
  });

  it("still lists the rules when the hits cannot be loaded", async () => {
    stubApi(routes({ [HITS_ROUTE]: () => ({ status: 500, body: { error: "boom" } }) }));
    renderInbox();

    expect(await rowNames()).toEqual(["Email", "Card", "Acme", "Project codes"]);
    expect(within(screen.getByRole("group", { name: "Money" })).getByText("0 hits in 24 h")).toBeInTheDocument();
  });

  it("shows the selected rule's 24 h count and the sets that use it", async () => {
    stubApi(
      routes({
        [HITS_ROUTE]: () => ({ status: 200, body: HITS }),
        "GET /api/rule-sets": () => ({ status: 200, body: SETS }),
      }),
    );
    renderInbox("/rules?rule=9");
    await heading("Project codes");

    expect(await screen.findByText("Hushed in 24 h")).toBeInTheDocument();
    const used = await screen.findByRole("list", { name: "Used by rule sets" });
    expect(within(used).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["default", "Support"]);
  });

  it("lists no rule set for a disabled rule", async () => {
    stubApi(routes({ "GET /api/rule-sets": () => ({ status: 200, body: SETS }) }));
    renderInbox("/rules?rule=2");
    await heading("Card");

    expect(await screen.findByText("None: the rule is disabled")).toBeInTheDocument();
  });

  it("searches name, label and pattern and shows an empty state", async () => {
    stubApi(routes());
    renderInbox();
    await list();

    fireEvent.change(screen.getByRole("searchbox", { name: "Search rules" }), { target: { value: "proj" } });
    expect(await rowNames()).toEqual(["Project codes"]);

    fireEvent.change(screen.getByRole("searchbox", { name: "Search rules" }), { target: { value: "nothing-here" } });
    expect(await screen.findByText("No rules match this filter.")).toBeInTheDocument();
  });

  it("selects the rule named in ?rule= and moves the selection with the arrow keys", async () => {
    stubApi(routes());
    renderInbox("/rules?rule=8");

    await heading("Acme");
    const listbox = await list();
    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    await heading("Project codes");
    fireEvent.keyDown(listbox, { key: "ArrowUp" });
    await heading("Acme");
    fireEvent.keyDown(listbox, { key: "ArrowUp" });
    await heading("Card");
  });

  it("selects the first listed rule by default", async () => {
    stubApi(routes());
    renderInbox();

    await heading("Email");
  });
});

describe("RulesInbox toggles and bulk actions", () => {
  // The list rows have no switch any more (ui14): the detail pane of the selected rule switches it.
  it("has no switch in the list rows; the status label says On or Off", async () => {
    stubApi(routes());
    renderInbox();
    const box = await list();

    expect(within(box).queryByRole("switch")).not.toBeInTheDocument();
    const email = within(box).getByRole("checkbox", { name: "Select Email" }).closest("[role=option]") as HTMLElement;
    const card = within(box).getByRole("checkbox", { name: "Select Card" }).closest("[role=option]") as HTMLElement;
    expect(within(email).getByText("On")).toBeInTheDocument();
    expect(within(card).getByText("Off")).toBeInTheDocument();
  });

  it("moves the detail switch at once and rolls back with a message when the server refuses", async () => {
    stubApi(
      routes({
        "PUT /api/rules/2": () => ({ status: 500, body: { error: "database is locked" } }),
      }),
    );
    renderInbox("/rules?rule=2");

    const toggle = await screen.findByRole("switch", { name: "Enabled: Card" });
    fireEvent.click(toggle);

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not enable Card: database is locked");
    expect(toggle).toHaveAttribute("aria-checked", "false");
  });

  it("saves a detail-pane switch change with updateRule and the list label follows", async () => {
    const calls = stubApi(
      routes({
        "PUT /api/rules/2": () => ({ status: 200, body: { ...rules[1], enabled: true } }),
      }),
    );
    renderInbox("/rules?rule=2");

    const toggle = await screen.findByRole("switch", { name: "Enabled: Card" });
    fireEvent.click(toggle);

    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "true"));
    expect(calls).toContainEqual(expect.objectContaining({ method: "PUT", path: "/api/rules/2", body: { enabled: true } }));
    const card = within(await list()).getByRole("checkbox", { name: "Select Card" }).closest("[role=option]") as HTMLElement;
    expect(within(card).getByText("On")).toBeInTheDocument();
  });

  it("disables three checked rules with three calls", async () => {
    const calls = stubApi(
      routes({
        "PUT /api/rules/8": () => ({ status: 200, body: {} }),
        "PUT /api/rules/9": () => ({ status: 200, body: {} }),
        "PUT /api/rules/1": () => ({ status: 200, body: {} }),
      }),
    );
    renderInbox();
    await list();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Acme" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Project codes" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Email" }));

    const bulk = screen.getByRole("toolbar", { name: "Bulk actions" });
    fireEvent.click(within(bulk).getByRole("button", { name: "Disable" }));

    await screen.findByText("3 of 3 rules disabled.");
    const puts = callsOf(calls, "PUT");
    expect(puts).toHaveLength(3);
    expect(puts.every((c) => JSON.stringify(c.body) === JSON.stringify({ enabled: false }))).toBe(true);
  });

  it("bulk delete skips built-ins and asks for confirmation first", async () => {
    const calls = stubApi(routes({ "DELETE /api/rules/8": () => ({ status: 204 }) }));
    renderInbox();
    await list();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Acme" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Email" }));
    fireEvent.click(within(screen.getByRole("toolbar", { name: "Bulk actions" })).getByRole("button", { name: "Delete" }));

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Delete rule?");
    expect(screen.getByText("1 built-in detector skipped: they cannot be deleted.")).toBeInTheDocument();
    expect(callsOf(calls, "DELETE")).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(callsOf(calls, "DELETE")).toHaveLength(1));
    expect(callsOf(calls, "DELETE")[0].path).toBe("/api/rules/8");
  });
});

describe("RulesInbox bulk toolbar", () => {
  function bulkBar(): HTMLElement {
    return screen.getByRole("toolbar", { name: "Bulk actions" });
  }

  function barButton(name: string): HTMLElement {
    return within(bulkBar()).getByRole("button", { name });
  }

  function selectAll(): HTMLInputElement {
    return screen.getByRole("checkbox", { name: "Select all visible rules" }) as HTMLInputElement;
  }

  it("shows the toolbar with disabled buttons before anything is selected", async () => {
    stubApi(routes());
    renderInbox();
    await list();

    expect(bulkBar()).toHaveTextContent("None selected");
    for (const name of ["Enable", "Disable", "Delete", "Clear"]) {
      expect(barButton(name)).toBeDisabled();
    }
    expect(selectAll().checked).toBe(false);
    expect(selectAll().indeterminate).toBe(false);
  });

  it("enables the bulk buttons after one selection, but keeps Delete off for a built-in", async () => {
    stubApi(routes());
    renderInbox();
    await list();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Email" }));

    expect(bulkBar()).toHaveTextContent("1 selected");
    expect(barButton("Enable")).toBeEnabled();
    expect(barButton("Disable")).toBeEnabled();
    expect(barButton("Clear")).toBeEnabled();
    expect(barButton("Delete")).toBeDisabled();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Acme" }));

    expect(bulkBar()).toHaveTextContent("2 selected");
    expect(barButton("Delete")).toBeEnabled();
  });

  it("selects every visible rule with the select-all checkbox, and clears on the second toggle", async () => {
    stubApi(routes());
    renderInbox();
    await list();

    fireEvent.click(screen.getByRole("button", { name: "Custom" }));
    expect(await rowNames()).toEqual(["Acme", "Project codes"]);

    fireEvent.click(selectAll());
    expect(bulkBar()).toHaveTextContent("2 selected");
    expect(screen.getByRole("checkbox", { name: "Select Acme" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Select Project codes" })).toBeChecked();
    expect(selectAll().checked).toBe(true);

    fireEvent.click(selectAll());
    expect(bulkBar()).toHaveTextContent("None selected");
    expect(screen.getByRole("checkbox", { name: "Select Acme" })).not.toBeChecked();
  });

  it("shows the select-all checkbox as indeterminate for a partial selection", async () => {
    stubApi(routes());
    renderInbox();
    await list();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Acme" }));

    expect(selectAll().indeterminate).toBe(true);
    expect(selectAll().checked).toBe(false);
  });

  it("keeps the same toolbar element when the selection changes", async () => {
    stubApi(routes());
    renderInbox();
    await list();

    const before = bulkBar();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Acme" }));
    expect(screen.getByRole("toolbar", { name: "Bulk actions" })).toBe(before);

    fireEvent.click(barButton("Clear"));
    expect(screen.getByRole("toolbar", { name: "Bulk actions" })).toBe(before);
  });
});

describe("RulesInbox custom editor", () => {
  it("sends only the changed fields on Save", async () => {
    const calls = stubApi(
      routes({
        "PUT /api/rules/9": () => ({ status: 200, body: { ...rules[2], name: "Project IDs" } }),
      }),
    );
    renderInbox("/rules?rule=9");
    await heading("Project codes");

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Project IDs" } });
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("region", { name: "Rule editor" })).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(callsOf(calls, "PUT")).toHaveLength(1));
    expect(callsOf(calls, "PUT")[0]).toEqual(expect.objectContaining({ path: "/api/rules/9", body: { name: "Project IDs" } }));
  });

  it("disables Save and explains an unsupported regex", async () => {
    stubApi(routes());
    renderInbox("/rules?rule=9");
    await heading("Project codes");

    fireEvent.change(screen.getByLabelText("Pattern"), { target: { value: "(?=A)PROJ" } });

    expect(screen.getByText(/Lookahead and lookbehind/)).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Rule editor" })).getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("disables Save when the label is empty", async () => {
    stubApi(routes());
    renderInbox("/rules?rule=9");
    await heading("Project codes");

    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "" } });

    expect(screen.getByText(/Label must start with/)).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Rule editor" })).getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("asks before deleting and then removes the rule", async () => {
    const calls = stubApi(routes({ "DELETE /api/rules/8": () => ({ status: 204 }) }));
    renderInbox("/rules?rule=8");
    await heading("Acme");

    fireEvent.click(within(screen.getByRole("region", { name: "Rule editor" })).getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Delete rule?");
    expect(callsOf(calls, "DELETE")).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(callsOf(calls, "DELETE")).toHaveLength(1));
    expect(callsOf(calls, "DELETE")[0].path).toBe("/api/rules/8");
  });

  it("duplicates a rule as '<name> (copy)' and adds ' 2' when the name is taken", async () => {
    const calls = stubApi(
      routes({
        "POST /api/rules": (body) => {
          const sent = body as { name: string };
          if (sent.name === "Project codes (copy)") return { status: 409, body: { error: "name already exists" } };
          return { status: 201, body: { id: 10, ...sent, enabled: true } };
        },
      }),
    );
    renderInbox("/rules?rule=9");
    await heading("Project codes");

    fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));

    await heading("Project codes (copy) 2");
    const posts = callsOf(calls, "POST");
    expect(posts.map((c) => (c.body as { name: string }).name)).toEqual([
      "Project codes (copy)",
      "Project codes (copy) 2",
    ]);
    expect(posts[1].body).toEqual({
      name: "Project codes (copy) 2",
      kind: "regex",
      pattern: "PROJ-\\d{4}",
      label: "PROJECT",
      enabled: true,
      stage: "pre",
    });
  });

  it("asks to discard unsaved changes before switching rules", async () => {
    stubApi(routes());
    renderInbox("/rules?rule=9");
    await heading("Project codes");

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Changed" } });
    fireEvent.click(within(await list()).getAllByRole("option")[0]);

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Discard unsaved changes?");
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep editing" }));
    await heading("Project codes");

    fireEvent.click(within(await list()).getAllByRole("option")[0]);
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Discard" }));
    await heading("Email");
  });
});

describe("RulesInbox built-in editor", () => {
  it("shows the description and the regex, and disables the detector", async () => {
    const calls = stubApi(
      routes({
        "PUT /api/rules/1": () => ({ status: 200, body: { ...rules[0], enabled: false } }),
      }),
    );
    renderInbox("/rules?rule=1");
    await heading("Email");

    expect(screen.getByText("Email addresses, such as jane@example.com.")).toBeInTheDocument();
    expect(screen.getByText("[a-z]+@[a-z]+")).toBeInTheDocument();
    expect(screen.getByText("No checksum or date validation.")).toBeInTheDocument();

    // The toolbar has a Disable button too, so the editor is searched on its own.
    fireEvent.click(within(screen.getByRole("region", { name: "Rule editor" })).getByRole("button", { name: "Disable" }));

    await waitFor(() => expect(callsOf(calls, "PUT")).toHaveLength(1));
    expect(callsOf(calls, "PUT")[0]).toEqual(expect.objectContaining({ path: "/api/rules/1", body: { enabled: false } }));
  });

  it("duplicates a validated built-in as a regex rule and notes that the copy has no checksum", async () => {
    const calls = stubApi(
      routes({
        "POST /api/rules": (body) => ({ status: 201, body: { id: 11, ...(body as object), enabled: true } }),
      }),
    );
    renderInbox("/rules?rule=2");
    await heading("Card");

    fireEvent.click(screen.getByRole("button", { name: "Duplicate as custom rule" }));

    await heading("Card (copy)");
    expect(await screen.findByRole("status")).toHaveTextContent("Copy has no checksum validation");
    expect(callsOf(calls, "POST")[0].body).toEqual({
      name: "Card (copy)",
      kind: "regex",
      pattern: "\\b\\d{13,16}\\b",
      label: "CARD",
      enabled: true,
    });
  });

  it("shows a fallback when the built-in patterns cannot be loaded", async () => {
    stubApi(
      routes({
        "GET /api/rules/builtin": () => ({ status: 502, body: { error: "proxy not running" } }),
      }),
    );
    renderInbox("/rules?rule=1");
    await heading("Email");

    expect(screen.getByText("Pattern unavailable (proxy not running)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Duplicate as custom rule" })).toBeDisabled();
  });
});

describe("RulesInbox editor actions", () => {
  it("finds the icon buttons of a built-in and a custom rule by their names", async () => {
    stubApi(routes());
    const { unmount } = renderInbox("/rules?rule=1");
    await heading("Email");
    const builtinEditor = screen.getByRole("region", { name: "Rule editor" });
    expect(within(builtinEditor).getByRole("button", { name: "Disable" })).toBeInTheDocument();
    expect(within(builtinEditor).getByRole("button", { name: "Duplicate as custom rule" })).toBeInTheDocument();
    unmount();

    renderInbox("/rules?rule=9");
    await heading("Project codes");
    const customEditor = screen.getByRole("region", { name: "Rule editor" });
    expect(within(customEditor).getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(within(customEditor).getByRole("button", { name: "Duplicate" })).toBeInTheDocument();
    expect(within(customEditor).getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });
});

describe("RulesInbox quick test", () => {
  it("sends the draft rule and marks the matches", async () => {
    const calls = stubApi(
      routes({
        "POST /api/test": () => ({
          status: 200,
          body: {
            cleaned: "Ask Acme about <PROJECT_1>, or write to jane@example.com.",
            matches: [{ rule_name: "Project codes", label: "PROJECT", placeholder: "<PROJECT_1>", start: 15, end: 24, value: "PROJ-1234" }],
            rules: [],
            errors: [],
            total_micros: 3,
          },
        }),
      }),
    );
    renderInbox("/rules?rule=9");
    await heading("Project codes");

    expect(await screen.findByText("1 match")).toBeInTheDocument();
    expect(screen.getByText("PROJ-1234", { selector: "mark" })).toBeInTheDocument();
    expect(callsOf(calls, "POST")[0].body).toEqual({
      text: SAMPLE,
      rules: [{ name: "Project codes", kind: "regex", pattern: "PROJ-\\d{4}", label: "PROJECT" }],
    });
  });

  it("shows engine errors", async () => {
    stubApi(
      routes({
        "POST /api/test": () => ({
          status: 200,
          body: { ...EMPTY_TEST, errors: ["invalid regular expression"] },
        }),
      }),
    );
    renderInbox("/rules?rule=9");
    await heading("Project codes");

    expect(await screen.findByRole("alert")).toHaveTextContent("invalid regular expression");
  });
});

describe("RulesInbox allow list placement", () => {
  const allow = { "GET /api/settings/allowlist": () => ({ status: 200, body: { entries: ["Acme Oy"] } }) };

  it("puts the allow list in the right column after the rule editor", async () => {
    stubApi(routes(allow));
    renderInbox("/rules?rule=9");
    const column = await screen.findByTestId("rules-right-column");
    const editor = within(column).getByRole("region", { name: "Rule editor" });
    const box = await within(column).findByLabelText("Allow list entries");
    expect(editor.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keeps unsaved allow list text when another rule is selected", async () => {
    stubApi(routes(allow));
    renderInbox("/rules?rule=9");
    const box = await screen.findByLabelText("Allow list entries");
    fireEvent.change(box, { target: { value: "Acme Oy\nNew entry" } });
    fireEvent.click(within(await list()).getByText("Email"));
    await heading("Email");
    expect(screen.getByLabelText("Allow list entries")).toHaveValue("Acme Oy\nNew entry");
  });

  it("shows the allow list when loading the rules fails", async () => {
    stubApi(routes({ ...allow, "GET /api/rules": () => ({ status: 500, body: { error: "boom" } }) }));
    renderInbox();
    expect(await screen.findByLabelText("Allow list entries")).toBeInTheDocument();
  });
});
