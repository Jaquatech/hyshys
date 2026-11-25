import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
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

function routes(extra: Routes = {}, sets: RuleSet[] = [DEFAULT, OPS, SUPPORT]): Routes {
  return {
    "GET /api/rule-sets": () => ({ status: 200, body: sets }),
    "GET /api/rules": () => ({ status: 200, body: rules }),
    "GET /api/clients": () => ({ status: 200, body: KNOWN }),
    ...extra,
  };
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/rule-sets"]}>
      <Link to="/rules">Rules</Link>
      <Routes>
        <Route path="/rule-sets" element={<RuleSetsInbox />} />
        <Route path="/rules" element={<p>Rules page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

const callsOf = (calls: Call[], method: string): Call[] => calls.filter((c) => c.method === method);
const cell = (rule: string, set: string) => screen.findByRole("checkbox", { name: `${rule} in ${set}` });
const saveButton = () => screen.getByRole("button", { name: "Save" });

// Steps that wait for async work get more than the default 1000 ms: CI runners are slower.
const SLOW = { timeout: 5000 };

beforeEach(() => {
  stubResizeObserver();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("rule sets matrix", () => {
  it("has the rules as rows and the sets as columns, default first, with ticks from each set", async () => {
    stubApi(routes());
    renderPage();

    const table = await screen.findByRole("table", {}, SLOW);
    const headers = within(table).getAllByRole("columnheader").map((h) => h.textContent ?? "");
    expect(headers[1]).toContain("default");
    expect(headers[2]).toContain("Ops");
    expect(headers[3]).toContain("Support");
    expect(await cell("Email", "Ops")).toBeChecked();
    expect(await cell("Project codes", "Ops")).not.toBeChecked();
    expect(await cell("Project codes", "Support")).toBeChecked();
  });

  it("shows the default column as locked ticks that cannot be changed", async () => {
    const calls = stubApi(routes());
    renderPage();

    const box = await cell("Project codes", "default");
    expect(box).toBeChecked();
    expect(box).toBeDisabled();
    expect(box.closest("td")).toHaveAttribute("title", "default always has every rule");
    fireEvent.click(box);
    expect(box).toBeChecked();
    expect(screen.queryByRole("region", { name: "Unsaved changes" })).not.toBeInTheDocument();
    expect(callsOf(calls, "PUT")).toHaveLength(0);
  });

  it("shows no save bar until something changes, then counts the changes", async () => {
    stubApi(routes());
    renderPage();

    fireEvent.click(await cell("Card", "Ops"));
    const bar = screen.getByRole("region", { name: "Unsaved changes" });
    expect(within(bar).getByText("1 change")).toBeInTheDocument();
    fireEvent.click(await cell("Email", "Support"));
    fireEvent.click(screen.getByRole("button", { name: "Remove web from Support" }));
    expect(within(bar).getByText("3 changes")).toBeInTheDocument();
  });

  it("Save sends one PUT per changed set with that set's rules and clients, and no other", async () => {
    const calls = stubApi(
      routes({
        "PUT /api/rule-sets/2": () => ({ status: 200, body: { ...OPS, rule_ids: [1, 2], moved: [] } }),
        "PUT /api/rule-sets/3": () => ({ status: 200, body: { ...SUPPORT, rule_ids: [9], clients: [], moved: [] } }),
      }),
    );
    renderPage();

    fireEvent.click(await cell("Card", "Ops"));
    fireEvent.click(await cell("Email", "Support"));
    fireEvent.click(screen.getByRole("button", { name: "Remove web from Support" }));
    fireEvent.click(saveButton());

    await waitFor(() => expect(callsOf(calls, "PUT")).toHaveLength(2), SLOW);
    const bodies = Object.fromEntries(callsOf(calls, "PUT").map((c) => [c.path, c.body]));
    expect(bodies["/api/rule-sets/2"]).toEqual({ name: "Ops", rule_ids: [1, 2], clients: ["agentdesk"] });
    expect(bodies["/api/rule-sets/3"]).toEqual({ name: "Support", rule_ids: [9], clients: [] });
    expect(await screen.findByText(/Saved Ops, Support\./, {}, SLOW)).toBeInTheDocument();
  });

  it("Discard drops every edit and the bar goes away", async () => {
    const calls = stubApi(routes());
    renderPage();

    const box = await cell("Card", "Ops");
    fireEvent.click(box);
    expect(box).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(box).not.toBeChecked();
    expect(screen.queryByRole("region", { name: "Unsaved changes" })).not.toBeInTheDocument();
    expect(callsOf(calls, "PUT")).toHaveLength(0);
  });

  it("Ctrl+S saves the changes", async () => {
    const calls = stubApi(
      routes({ "PUT /api/rule-sets/2": () => ({ status: 200, body: { ...OPS, rule_ids: [1, 2], moved: [] } }) }),
    );
    renderPage();

    fireEvent.click(await cell("Card", "Ops"));
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    await waitFor(() => expect(callsOf(calls, "PUT")).toHaveLength(1), SLOW);
  });

  it("warns when a set ends up with no rules", async () => {
    stubApi(routes());
    renderPage();

    fireEvent.click(await cell("Email", "Ops"));
    expect(screen.getByText(/No rules are ticked for Ops/)).toBeInTheDocument();
  });

  it("shows the server's message when a save fails and keeps the edit", async () => {
    stubApi(routes({ "PUT /api/rule-sets/2": () => ({ status: 400, body: { error: "unknown rule ids: 99" } }) }));
    renderPage();

    fireEvent.click(await cell("Card", "Ops"));
    fireEvent.click(saveButton());
    expect(await screen.findByRole("alert", {}, SLOW)).toHaveTextContent("Could not save Ops: unknown rule ids: 99");
    expect(await cell("Card", "Ops")).toBeChecked();
    expect(screen.getByRole("region", { name: "Unsaved changes" })).toBeInTheDocument();
  });
});

describe("rule sets matrix: clients", () => {
  const addField = (set: string) => screen.findByRole("combobox", { name: `Add client to ${set}` });

  it("Enter adds a client chip to the set's header and Save sends it", async () => {
    const calls = stubApi(
      routes({ "PUT /api/rule-sets/3": () => ({ status: 200, body: { ...SUPPORT, clients: ["cli", "web"], moved: [] } }) }),
    );
    renderPage();

    const field = await addField("Support");
    fireEvent.change(field, { target: { value: "cli" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(screen.getByRole("button", { name: "Remove cli from Support" })).toBeInTheDocument();
    fireEvent.click(saveButton());
    await waitFor(() => expect(callsOf(calls, "PUT")).toHaveLength(1), SLOW);
    expect(callsOf(calls, "PUT")[0].body).toEqual({ name: "Support", rule_ids: [1, 9], clients: ["cli", "web"] });
  });

  it("Save adds a valid client still in the add field", async () => {
    const calls = stubApi(
      routes({ "PUT /api/rule-sets/3": () => ({ status: 200, body: { ...SUPPORT, clients: ["cli", "web"], moved: [] } }) }),
    );
    renderPage();

    fireEvent.change(await addField("Support"), { target: { value: "cli" } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(callsOf(calls, "PUT")).toHaveLength(1), SLOW);
    expect(callsOf(calls, "PUT")[0].body).toEqual({ name: "Support", rule_ids: [1, 9], clients: ["cli", "web"] });
  });

  it("an invalid client name is refused with a message, on Enter and on Save", async () => {
    const calls = stubApi(routes());
    renderPage();

    const field = await addField("Ops");
    fireEvent.change(field, { target: { value: "agent desk" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(screen.getByRole("alert")).toHaveTextContent(/Client names are 1 to 64 characters/);
    expect(screen.queryByRole("button", { name: /Remove agent desk/ })).not.toBeInTheDocument();
    fireEvent.click(saveButton());
    expect(callsOf(calls, "PUT")).toHaveLength(0);
  });

  it("moving a client to another set takes it out of the first and reports the move after the save", async () => {
    const calls = stubApi(
      routes({
        "PUT /api/rule-sets/2": () => ({ status: 200, body: { ...OPS, clients: ["agentdesk", "web"], moved: [] } }),
        "PUT /api/rule-sets/3": () => ({ status: 200, body: { ...SUPPORT, clients: [], moved: [] } }),
      }),
    );
    renderPage();

    const field = await addField("Ops");
    fireEvent.change(field, { target: { value: "web" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(screen.queryByRole("button", { name: "Remove web from Support" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove web from Ops" })).toBeInTheDocument();
    fireEvent.click(saveButton());
    await waitFor(() => expect(callsOf(calls, "PUT")).toHaveLength(2), SLOW);
    const bodies = Object.fromEntries(callsOf(calls, "PUT").map((c) => [c.path, c.body]));
    expect(bodies["/api/rule-sets/2"]).toEqual({ name: "Ops", rule_ids: [1], clients: ["agentdesk", "web"] });
    expect(bodies["/api/rule-sets/3"]).toEqual({ name: "Support", rule_ids: [1, 9], clients: [] });
  });

  it("reports clients the server moved", async () => {
    stubApi(
      routes({
        "PUT /api/rule-sets/2": () => ({
          status: 200,
          body: { ...OPS, clients: ["agentdesk", "cli"], moved: [{ client: "cli", from: "Support" }] },
        }),
      }),
    );
    renderPage();

    const field = await addField("Ops");
    fireEvent.change(field, { target: { value: "cli" } });
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.click(saveButton());
    expect(await screen.findByText(/Saved Ops\. Moved to Ops: cli \(from Support\)\./, {}, SLOW)).toBeInTheDocument();
  });

  it("the default column takes clients but sends only them", async () => {
    const calls = stubApi(
      routes({ "PUT /api/rule-sets/1": () => ({ status: 200, body: { ...DEFAULT, clients: ["cli"], moved: [] } }) }),
    );
    renderPage();

    const field = await addField("default");
    fireEvent.change(field, { target: { value: "cli" } });
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.click(saveButton());
    await waitFor(() => expect(callsOf(calls, "PUT")).toHaveLength(1), SLOW);
    expect(callsOf(calls, "PUT")[0].body).toEqual({ clients: ["cli"] });
  });
});

describe("rule sets matrix: new and deleted sets", () => {
  it("New rule set adds a column; the POST carries its name, ticks and clients", async () => {
    const created: RuleSet = { id: 4, name: "Dev", all_rules: false, rule_ids: [1], clients: ["cli"], created_at: null };
    let sets = [DEFAULT, OPS, SUPPORT];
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

    fireEvent.click(await screen.findByRole("button", { name: "New rule set" }, SLOW));
    fireEvent.change(screen.getByRole("textbox", { name: "Name of the new rule set" }), { target: { value: "Dev" } });
    fireEvent.click(await cell("Email", "Dev"));
    const field = screen.getByRole("combobox", { name: "Add client to Dev" });
    fireEvent.change(field, { target: { value: "cli" } });
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.click(saveButton());

    await waitFor(() => expect(callsOf(calls, "POST")).toHaveLength(1), SLOW);
    expect(callsOf(calls, "POST")[0].body).toEqual({ name: "Dev", rule_ids: [1], clients: ["cli"] });
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Name of the new rule set" })).not.toBeInTheDocument(), SLOW);
    expect(screen.getByRole("columnheader", { name: /Dev/ })).toBeInTheDocument();
  });

  it("refuses a new set without a name or with a reserved one, and sends nothing", async () => {
    const calls = stubApi(routes());
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "New rule set" }, SLOW));
    expect(saveButton()).toBeDisabled();
    expect(screen.getByText("Give the new rule set a name.")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Name of the new rule set" }), { target: { value: "default" } });
    expect(screen.getAllByText("The name default is reserved.").length).toBeGreaterThan(0);
    expect(saveButton()).toBeDisabled();
    expect(callsOf(calls, "POST")).toHaveLength(0);
  });

  it("Remove on a new rule set drops its column and the bar goes away when nothing else changed", async () => {
    const calls = stubApi(routes());
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "New rule set" }, SLOW));
    expect(saveButton()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Remove the new rule set" }));
    expect(screen.queryByRole("textbox", { name: "Name of the new rule set" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Unsaved changes" })).not.toBeInTheDocument();
    expect(callsOf(calls, "POST")).toHaveLength(0);
  });

  it("Remove on a new rule set sends back its clients and keeps other edits saving without the new set", async () => {
    const calls = stubApi(
      routes({ "PUT /api/rule-sets/2": () => ({ status: 200, body: { ...OPS, rule_ids: [1, 2], moved: [] } }) }),
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "New rule set" }, SLOW));
    const field = screen.getByRole("combobox", { name: "Add client to the new rule set" });
    fireEvent.change(field, { target: { value: "web" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(screen.getByRole("button", { name: "Remove web from the new rule set" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove web from Support" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Remove the new rule set" }));
    expect(screen.getByRole("button", { name: "Remove web from Support" })).toBeInTheDocument();
    fireEvent.click(await cell("Card", "Ops"));
    fireEvent.click(saveButton());

    await waitFor(() => expect(callsOf(calls, "PUT")).toHaveLength(1), SLOW);
    expect(callsOf(calls, "PUT")[0].path).toBe("/api/rule-sets/2");
    expect(callsOf(calls, "PUT")[0].body).toEqual({ name: "Ops", rule_ids: [1, 2], clients: ["agentdesk"] });
    expect(callsOf(calls, "POST")).toHaveLength(0);
  });

  it("Rename in the column menu changes the set's name in the PUT", async () => {
    const calls = stubApi(
      routes({ "PUT /api/rule-sets/3": () => ({ status: 200, body: { ...SUPPORT, name: "Help", moved: [] } }) }),
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Options for Support" }, SLOW));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Name of Support" }), { target: { value: "Help" } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(callsOf(calls, "PUT")).toHaveLength(1), SLOW);
    expect(callsOf(calls, "PUT")[0].body).toEqual({ name: "Help", rule_ids: [1, 9], clients: ["web"] });
  });

  it("the default column has no menu, so it cannot be deleted or renamed", async () => {
    stubApi(routes());
    renderPage();

    await screen.findByRole("button", { name: "Options for Ops" }, SLOW);
    expect(screen.queryByRole("button", { name: "Options for default" })).not.toBeInTheDocument();
  });

  it("Delete in the column menu asks first, names the clients that fall back, then deletes", async () => {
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
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Options for Ops" }, SLOW));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete rule set" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/agentdesk will fall back to default/)).toBeInTheDocument();
    expect(callsOf(calls, "DELETE")).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(callsOf(calls, "DELETE")).toHaveLength(1), SLOW);
    expect(callsOf(calls, "DELETE")[0].path).toBe("/api/rule-sets/2");
    expect(await screen.findByText(/Deleted Ops\. agentdesk now use default\./, {}, SLOW)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Options for Ops" })).not.toBeInTheDocument(), SLOW);
  });

  it("keeps the dialog open and shows the error when the delete fails", async () => {
    stubApi(routes({ "DELETE /api/rule-sets/3": () => ({ status: 500, body: { error: "internal error" } }) }));
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Options for Support" }, SLOW));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete rule set" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("internal error");
  });
});

describe("rule sets matrix: loading and leaving", () => {
  it("shows an error with Retry when the admin API cannot be reached", async () => {
    stubApi({});
    renderPage();
    expect(await screen.findByRole("alert", {}, SLOW)).toHaveTextContent(/Could not load rule sets/);
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("clicking a link away from the page with unsaved changes asks first; Keep editing stays", async () => {
    stubApi(routes());
    renderPage();

    fireEvent.click(await cell("Card", "Ops"));
    fireEvent.click(screen.getByRole("link", { name: "Rules" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Discard unsaved changes?")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep editing" }));
    expect(screen.queryByText("Rules page")).not.toBeInTheDocument();
    expect(await cell("Card", "Ops")).toBeChecked();
  });

  it("Discard in that dialog leaves the page", async () => {
    stubApi(routes());
    renderPage();

    fireEvent.click(await cell("Card", "Ops"));
    fireEvent.click(screen.getByRole("link", { name: "Rules" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Discard" }));
    expect(await screen.findByText("Rules page")).toBeInTheDocument();
  });

  it("leaves without asking when nothing changed", async () => {
    stubApi(routes());
    renderPage();

    await cell("Card", "Ops");
    fireEvent.click(screen.getByRole("link", { name: "Rules" }));
    expect(await screen.findByText("Rules page")).toBeInTheDocument();
  });

  it("asks the browser before the tab is closed while there are unsaved changes", async () => {
    stubApi(routes());
    renderPage();

    const clean = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    fireEvent.click(await cell("Card", "Ops"));
    const dirty = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
  });
});
