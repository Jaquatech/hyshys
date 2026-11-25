import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RuleSetsInbox } from "./RuleSetsInbox";
import { stubApi, stubResizeObserver, type Call, type Reply } from "@/components/rules/test-helpers";
import type { KnownClient, RuleSet } from "@/lib/api-rule-sets";
import type { Rule } from "@/lib/types";

const rules: Rule[] = [
  { id: 1, name: "Email", kind: "builtin", pattern: "email", label: "EMAIL", enabled: true },
  { id: 2, name: "Card", kind: "builtin", pattern: "card", label: "CARD", enabled: false },
  { id: 9, name: "Project codes", kind: "regex", pattern: "PROJ-\\d{4}", label: "PROJECT", enabled: true },
];

const DEFAULT: RuleSet = {
  id: 1,
  name: "default",
  all_rules: true,
  rule_ids: [],
  clients: [],
  created_at: "2026-11-01 10:00:00",
};
const OPS: RuleSet = {
  id: 2,
  name: "Ops",
  all_rules: false,
  rule_ids: [1],
  clients: ["agentdesk"],
  created_at: "2026-11-02 10:00:00",
};
const SUPPORT: RuleSet = {
  id: 3,
  name: "Support",
  all_rules: false,
  rule_ids: [1, 9],
  clients: ["web"],
  created_at: "2026-11-03 10:00:00",
};

const KNOWN: KnownClient[] = [
  { name: "agentdesk", rule_set_id: 2, last_seen: "2026-11-20 10:00:00" },
  { name: "cli", rule_set_id: null, last_seen: "2026-11-23 07:00:00" },
  { name: "web", rule_set_id: 3, last_seen: null },
];

type Routes = Record<string, (body: unknown) => Reply>;

// Routes every test needs. A test adds or replaces routes through `extra`.
function routes(extra: Routes = {}, sets: RuleSet[] = [DEFAULT, OPS, SUPPORT]): Routes {
  return {
    "GET /api/rule-sets": () => ({ status: 200, body: sets }),
    "GET /api/rules": () => ({ status: 200, body: rules }),
    "GET /api/clients": () => ({ status: 200, body: KNOWN }),
    ...extra,
  };
}

function renderPage(path = "/rule-sets") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <RuleSetsInbox />
    </MemoryRouter>,
  );
}

const setButton = (name: RegExp) => screen.findByRole("button", { name });

function callsOf(calls: Call[], method: string): Call[] {
  return calls.filter((c) => c.method === method);
}

function editorSection(): HTMLElement {
  return screen.getByRole("region", { name: "Rule set editor" });
}

// The editor has loaded the set once its name field shows the set's name.
const loadedName = (name: string) => waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue(name));

const saveButtons = () => screen.queryAllByRole("button", { name: "Save" });

// Steps that wait for async work (a fetch, then a re-render) get more than the default 1000 ms: CI runners are slower.
const SLOW = { timeout: 5000 };

beforeEach(() => {
  stubResizeObserver();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("RuleSetsInbox list", () => {
  it("lists the sets with rule and client counts, default first", async () => {
    stubApi(routes());
    renderPage();

    const items = within(await screen.findByRole("list", { name: "Rule set list" })).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual([
      "defaultevery rule · 0 clients",
      "Ops1 rule · 1 client",
      "Support2 rules · 1 client",
    ]);
  });

  it("shows the empty hint when only the default set exists", async () => {
    stubApi(routes({}, [DEFAULT]));
    renderPage();

    expect(await screen.findByText(/No other rule sets yet/)).toBeInTheDocument();
  });

  it("shows an error with Retry when the admin API cannot be reached", async () => {
    const calls = stubApi(routes({ "GET /api/rule-sets": () => ({ status: 500, body: { error: "boom" } }) }));
    renderPage();

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load rule sets: boom");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(callsOf(calls, "GET").length).toBeGreaterThan(3));
  });
});

describe("RuleSetsInbox editor", () => {
  it("selecting a set loads its name, rules and clients into the editor", async () => {
    stubApi(routes());
    renderPage();

    fireEvent.click(await setButton(/^Ops/));
    await loadedName("Ops");
    expect(screen.getByLabelText("Name")).toHaveValue("Ops");
    expect(screen.getByRole("checkbox", { name: "Include Email" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Include Project codes" })).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Remove agentdesk" })).toBeInTheDocument();
    expect(screen.getByText("All changes saved")).toBeInTheDocument();
  });

  it("the default set is read-only except for its clients", async () => {
    stubApi(routes());
    renderPage("/rule-sets?set=1");

    await loadedName("default");
    expect(screen.getByLabelText("Name")).toBeDisabled();
    const email = screen.getByRole("checkbox", { name: "Include Email" });
    expect(email).toBeChecked();
    expect(email).toBeDisabled();
    expect(screen.getByText("Contains every rule.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("the default set shows its rules as a read-only list beside the clients", async () => {
    stubApi(routes());
    renderPage("/rule-sets?set=1");

    await loadedName("default");
    const rulesList = within(screen.getByRole("region", { name: "Rules in this set" })).getByRole("group", {
      name: "Rules",
    });
    const boxes = within(rulesList).getAllByRole("checkbox");
    expect(boxes).toHaveLength(rules.length);
    for (const box of boxes) {
      expect(box).toBeChecked();
      expect(box).toBeDisabled();
    }
    expect(screen.getByRole("region", { name: "Clients in this set" })).toBeInTheDocument();
  });

  it("puts the header with the name, Delete and Save at the top of the rules column, clients beside it", async () => {
    stubApi(routes());
    renderPage();

    fireEvent.click(await setButton(/^Ops/));
    await loadedName("Ops");
    const columns = screen.getByTestId("rule-set-columns");
    const [rulesColumn, clientsColumn] = Array.from(columns.children);
    const header = rulesColumn.querySelector("header");
    const rulesRegion = screen.getByRole("region", { name: "Rules in this set" });
    const clientsRegion = screen.getByRole("region", { name: "Clients in this set" });

    expect(header).not.toBeNull();
    expect(header?.firstElementChild).toContainElement(screen.getByLabelText("Name"));
    expect(header).toContainElement(screen.getByRole("button", { name: "Delete" }));
    expect(header).toContainElement(screen.getByRole("button", { name: "Save" }));
    expect(rulesColumn.firstElementChild).toBe(header);
    expect(rulesColumn).toContainElement(rulesRegion);
    expect(clientsColumn).toContainElement(clientsRegion);
    expect(clientsColumn).not.toContainElement(screen.getByRole("button", { name: "Save" }));
    expect(rulesRegion.compareDocumentPosition(clientsRegion) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keeps one Save button in the DOM", async () => {
    stubApi(routes());
    renderPage("/rule-sets?set=2");

    await loadedName("Ops");
    expect(saveButtons()).toHaveLength(1);
  });

  it("the default set has a Save button but no Delete", async () => {
    stubApi(routes());
    renderPage("/rule-sets?set=1");

    await loadedName("default");
    expect(saveButtons()).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
  });

  it("Save is disabled without changes and says why", async () => {
    stubApi(routes());
    renderPage("/rule-sets?set=2");

    await loadedName("Ops");
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    expect(save).toHaveAttribute("title", "No changes to save");
  });

  it("Ctrl+S in the editor saves the changes", async () => {
    const calls = stubApi(
      routes({
        "PUT /api/rule-sets/2": () => ({ status: 200, body: { ...OPS, rule_ids: [1, 9], moved: [] } }),
      }),
    );
    renderPage("/rule-sets?set=2");

    await loadedName("Ops");
    fireEvent.click(screen.getByRole("checkbox", { name: "Include Project codes" }));
    fireEvent.keyDown(screen.getByLabelText("Name"), { key: "s", ctrlKey: true });

    await waitFor(() => expect(callsOf(calls, "PUT")).toHaveLength(1));
    expect(callsOf(calls, "PUT")[0].body).toEqual({ name: "Ops", rule_ids: [1, 9], clients: ["agentdesk"] });
  });

  it("Enter in the client field adds the client", async () => {
    stubApi(routes());
    renderPage("/rule-sets?set=2");

    await loadedName("Ops");
    fireEvent.change(screen.getByRole("combobox", { name: "Add client" }), { target: { value: "cli" } });
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Add client" }), { key: "Enter" });

    expect(screen.getByRole("button", { name: "Remove cli" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Add client" })).toHaveValue("");
  });

  it("Save sends a valid client still in the add field", async () => {
    const calls = stubApi(
      routes({
        "PUT /api/rule-sets/2": () => ({ status: 200, body: { ...OPS, clients: ["agentdesk", "cli"], moved: [] } }),
      }),
    );
    renderPage("/rule-sets?set=2");

    await loadedName("Ops");
    fireEvent.change(screen.getByRole("combobox", { name: "Add client" }), { target: { value: "cli" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(callsOf(calls, "PUT")).toHaveLength(1));
    expect(callsOf(calls, "PUT")[0].body).toEqual({ name: "Ops", rule_ids: [1], clients: ["agentdesk", "cli"] });
  });

  it("Save with an invalid client in the add field sends nothing and shows the message", async () => {
    const calls = stubApi(routes());
    renderPage("/rule-sets?set=2");

    await loadedName("Ops");
    fireEvent.change(screen.getByRole("combobox", { name: "Add client" }), { target: { value: "agent desk" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText(/Client names are 1 to 64 characters/)).toBeInTheDocument();
    expect(callsOf(calls, "PUT")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Remove agent desk" })).not.toBeInTheDocument();
  });

  it("the editor and its columns have min-w-0 so they never grow past their column", async () => {
    stubApi(routes());
    renderPage("/rule-sets?set=2");

    await loadedName("Ops");
    const columns = screen.getByTestId("rule-set-columns");
    expect(columns).toHaveClass("min-w-0");
    expect(editorSection()).toHaveClass("min-w-0");
    for (const column of Array.from(columns.children)) {
      expect(column).toHaveClass("min-w-0");
    }
    expect(screen.getByRole("combobox", { name: "Add client" })).toHaveClass("min-w-[10rem]", "flex-1");
  });

  it("warns when a set has no rules", async () => {
    stubApi(routes());
    renderPage("/rule-sets?set=new");

    expect(await screen.findByText(/clients on this set are not cleaned at all/)).toBeInTheDocument();
  });

  it("creating a set sends the name, the rules and the clients", async () => {
    // A small stateful stand-in: the list the page reloads after the save includes the new set, as the server's would.
    let sets = [DEFAULT, OPS, SUPPORT];
    const created: RuleSet = {
      id: 4,
      name: "Support",
      all_rules: false,
      rule_ids: [1],
      clients: ["agentdesk"],
      created_at: "2026-11-25 09:00:00",
    };
    const calls = stubApi(
      routes({
        "GET /api/rule-sets": () => ({ status: 200, body: sets }),
        "POST /api/rule-sets": () => {
          sets = [...sets, created];
          return { status: 201, body: { ...created, moved: [] } };
        },
      }),
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /^New set/ }, SLOW));
    fireEvent.change(await screen.findByLabelText("Name", {}, SLOW), { target: { value: "Support" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Include Email" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Add client" }), { target: { value: "agentdesk" } });
    fireEvent.click(screen.getByRole("button", { name: "Add client" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(callsOf(calls, "POST")).toHaveLength(1), SLOW);
    expect(callsOf(calls, "POST")[0].body).toEqual({ name: "Support", rule_ids: [1], clients: ["agentdesk"] });
    // Wait for the settled screen: the saved set's editor (it has a Delete button; the new-set editor does not)
    // with the notice. Reading the notice from an earlier render would find a node the editor replaces.
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
      expect(screen.getByLabelText("Name")).toHaveValue("Support");
      expect(screen.getByText("Saved Support.")).toBeInTheDocument();
    }, SLOW);
  });

  it("refuses an invalid name and does not save", async () => {
    const calls = stubApi(routes());
    renderPage("/rule-sets?set=new");

    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "default" } });
    expect(screen.getByText("The name default is reserved.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(callsOf(calls, "POST")).toHaveLength(0);
  });

  it("toggling a rule and removing a client mark the set unsaved and send them on save", async () => {
    const calls = stubApi(
      routes({
        "PUT /api/rule-sets/2": () => ({ status: 200, body: { ...OPS, rule_ids: [1, 9], clients: [], moved: [] } }),
      }),
    );
    renderPage("/rule-sets?set=2");

    await loadedName("Ops");
    fireEvent.click(screen.getByRole("checkbox", { name: "Include Project codes" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove agentdesk" }));
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(callsOf(calls, "PUT")).toHaveLength(1));
    expect(callsOf(calls, "PUT")[0].body).toEqual({ name: "Ops", rule_ids: [1, 9], clients: [] });
  });

  it("select none clears the rules shown", async () => {
    stubApi(routes());
    renderPage("/rule-sets?set=3");

    await loadedName("Support");
    fireEvent.click(screen.getByRole("button", { name: "Select none" }));
    expect(screen.getByRole("checkbox", { name: "Include Email" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Include Project codes" })).not.toBeChecked();
    expect(screen.getByText("No rules are selected: clients on this set are not cleaned at all.")).toBeInTheDocument();
  });

  it("adding a client that is on another set warns, and the save reports the move", async () => {
    const calls = stubApi(
      routes({
        "PUT /api/rule-sets/2": () => ({
          status: 200,
          body: { ...OPS, clients: ["agentdesk", "web"], moved: [{ client: "web", from: "Support" }] },
        }),
      }),
    );
    renderPage("/rule-sets?set=2");

    await loadedName("Ops");
    fireEvent.change(screen.getByRole("combobox", { name: "Add client" }), { target: { value: "web" } });
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Add client" }), { key: "Enter" });
    expect(screen.getByText("web is on Support. Saving moves it to Ops.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(callsOf(calls, "PUT")).toHaveLength(1));
    expect(await screen.findByText(/Saved Ops\. Moved to Ops: web \(from Support\)\./)).toBeInTheDocument();
  });

  it("rejects a malformed client name before saving", async () => {
    stubApi(routes());
    renderPage("/rule-sets?set=2");

    await loadedName("Ops");
    fireEvent.change(screen.getByRole("combobox", { name: "Add client" }), { target: { value: "agent desk" } });
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Add client" }), { key: "Enter" });
    expect(screen.getByText(/Client names are 1 to 64 characters/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove agent desk" })).not.toBeInTheDocument();
  });

  it("shows the server's message when a save fails", async () => {
    stubApi(
      routes({
        "PUT /api/rule-sets/2": () => ({ status: 400, body: { error: "unknown rule ids: 99" } }),
      }),
    );
    renderPage("/rule-sets?set=2");

    await loadedName("Ops");
    fireEvent.click(screen.getByRole("checkbox", { name: "Include Card" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not save: unknown rule ids: 99");
  });

  it("shows the set each known client is on", async () => {
    stubApi(routes());
    renderPage("/rule-sets?set=2");

    const table = await screen.findByRole("table", { name: "Known clients and the set each one is on" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining("agentdesk"),
      expect.stringContaining("cli"),
      expect.stringContaining("web"),
    ]);
    expect(within(rows[1]).getByText("default")).toBeInTheDocument();
    expect(within(rows[2]).getByText("Support")).toBeInTheDocument();
  });

  it("switching sets with unsaved changes asks first", async () => {
    stubApi(routes());
    renderPage("/rule-sets?set=2");

    await loadedName("Ops");
    fireEvent.click(screen.getByRole("checkbox", { name: "Include Card" }));
    fireEvent.click(await setButton(/^Support/));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Your changes to \"Ops\" will be lost.")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep editing" }));
    await loadedName("Ops");
  });
});

describe("RuleSetsInbox delete", () => {
  it("asks for confirmation, says which clients fall back to default, then deletes", async () => {
    // A small stateful stand-in: after the delete the list no longer has Ops, as the server's would not.
    let sets = [DEFAULT, OPS, SUPPORT];
    const calls = stubApi(
      routes({
        "GET /api/rule-sets": () => ({ status: 200, body: sets }),
        "DELETE /api/rule-sets/2": () => {
          sets = [DEFAULT, SUPPORT];
          return { status: 204 };
        },
      }),
    );
    renderPage("/rule-sets?set=2");

    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("Ops"), SLOW);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog", {}, SLOW);
    expect(await within(dialog).findByText(/agentdesk will fall back to default/, {}, SLOW)).toBeInTheDocument();
    expect(callsOf(calls, "DELETE")).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(callsOf(calls, "DELETE")).toHaveLength(1), SLOW);
    expect(callsOf(calls, "DELETE")[0].path).toBe("/api/rule-sets/2");
    // Wait for the settled screen: the default set's editor (its name is "default") with the notice.
    await waitFor(() => {
      expect(screen.getByLabelText("Name")).toHaveValue("default");
      expect(screen.getByText(/Deleted Ops\. agentdesk now use default\./)).toBeInTheDocument();
    }, SLOW);
  });

  it("keeps the dialog open and shows the error when the delete fails", async () => {
    stubApi(
      routes({ "DELETE /api/rule-sets/3": () => ({ status: 500, body: { error: "internal error" } }) }),
    );
    renderPage("/rule-sets?set=3");

    await loadedName("Support");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("internal error");
  });
});
