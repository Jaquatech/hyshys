import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RuleSetsInbox } from "@/components/rule-sets/RuleSetsInbox";
import { RulesInbox } from "./RulesInbox";
import { stubApi, stubResizeObserver, type Call, type Reply } from "./test-helpers";
import { setsUsing } from "./RuleStats";
import type { Rule } from "@/lib/types";

// Pack rules (eu05a): rows with kind builtin, name and pattern = the spec id, and pack, country, retired.
const rules: Rule[] = [
  { id: 1, name: "Email", kind: "builtin", pattern: "email", label: "EMAIL", enabled: true, pack: null, country: null, retired: false },
  { id: 20, name: "fi.alv", kind: "builtin", pattern: "fi.alv", label: "VAT", enabled: false, pack: "country-fi", country: "FI", retired: false },
  { id: 21, name: "nl.bsn", kind: "builtin", pattern: "nl.bsn", label: "NATIONAL_ID", enabled: true, pack: "country-nl", country: "NL", retired: false },
  { id: 22, name: "de.old", kind: "builtin", pattern: "de.old", label: "OLD_ID", enabled: false, pack: "country-de", country: "DE", retired: true },
];

const SETS = [
  { id: 1, name: "default", all_rules: true, rule_ids: [], clients: [], created_at: null },
  { id: 3, name: "Finland", all_rules: false, rule_ids: [1, 20, 22], clients: ["fi-agent"], created_at: null },
];

type Routes = Record<string, (body: unknown) => Reply>;

const routes = (extra: Routes = {}): Routes => ({
  "GET /api/rules": () => ({ status: 200, body: rules }),
  "GET /api/rules/builtin": () => ({ status: 200, body: [{ name: "email", label: "EMAIL", pattern: "x", validated: false }] }),
  "GET /api/rule-sets": () => ({ status: 200, body: SETS }),
  "GET /api/clients": () => ({ status: 200, body: [] }),
  "POST /api/test": () => ({ status: 200, body: { cleaned: "", matches: [], rules: [], errors: [], total_micros: 0 } }),
  ...extra,
});

const SLOW = { timeout: 5000 };

beforeEach(() => stubResizeObserver());
afterEach(() => vi.unstubAllGlobals());

const putCalls = (calls: Call[]) => calls.filter((c) => c.method === "PUT");

describe("Rules page with pack rows", () => {
  it("lists pack rules with their pack id and shows a retired row as retired", async () => {
    stubApi(routes());
    render(
      <MemoryRouter initialEntries={["/rules"]}>
        <RulesInbox />
      </MemoryRouter>,
    );
    const list = await screen.findByRole("listbox", { name: "Rule list" }, SLOW);
    expect(within(list).getByText("country-fi")).toBeInTheDocument();
    expect(within(list).getByText("country-nl")).toBeInTheDocument();
    const status = (name: string) =>
      within(within(list).getByRole("checkbox", { name: `Select ${name}` }).closest("[role=option]") as HTMLElement);
    // Retired and off: the words say it. fi.alv is off but a member of the Finland set, nl.bsn is on.
    expect(status("de.old").getByText("Retired")).toBeInTheDocument();
    expect(status("fi.alv").getByText("In sets")).toBeInTheDocument();
    expect(status("nl.bsn").getByText("On")).toBeInTheDocument();
    expect(within(list).queryByRole("switch")).not.toBeInTheDocument();
  });

  it("detail pane: a retired pack rule's switch is disabled, another pack rule's is not", async () => {
    stubApi(routes());
    const { unmount } = render(
      <MemoryRouter initialEntries={["/rules?rule=22"]}>
        <RulesInbox />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("switch", { name: "Enabled: de.old" }, SLOW)).toBeDisabled();
    unmount();
    render(
      <MemoryRouter initialEntries={["/rules?rule=20"]}>
        <RulesInbox />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("switch", { name: "Enabled: fi.alv" }, SLOW)).not.toBeDisabled();
  });

  it("a disabled pack rule says it is off in the default set and used where a set includes it, with no copy button", async () => {
    stubApi(routes());
    render(
      <MemoryRouter initialEntries={["/rules?rule=20"]}>
        <RulesInbox />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("heading", { level: 2, name: "fi.alv" }, SLOW)).toBeInTheDocument();
    expect(screen.getByText(/Pack rule · country-fi · FI/)).toBeInTheDocument();
    expect(screen.getAllByText(/Off in the default set; used in the rule sets that include it\./).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Duplicate as custom rule" })).not.toBeInTheDocument();
    expect(screen.queryByText("Pattern unavailable")).not.toBeInTheDocument();
    // The stats card lists the set that includes it, not default.
    const used = await screen.findByRole("list", { name: "Used by rule sets" }, SLOW);
    expect(within(used).getByText("Finland")).toBeInTheDocument();
    expect(within(used).queryByText("default")).not.toBeInTheDocument();
  });

  it("a retired pack rule cannot be switched on", async () => {
    const calls = stubApi(routes());
    render(
      <MemoryRouter initialEntries={["/rules?rule=22"]}>
        <RulesInbox />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("heading", { level: 2, name: "de.old" }, SLOW)).toBeInTheDocument();
    expect(screen.getByText(/Retired: this identifier is no longer in any pack/)).toBeInTheDocument();
    // The bulk toolbar has an Enable button too; both are disabled.
    for (const b of screen.getAllByRole("button", { name: "Enable" })) expect(b).toBeDisabled();
    fireEvent.click(screen.getAllByRole("button", { name: "Enable" }).at(-1)!);
    expect(putCalls(calls)).toHaveLength(0);
  });

  it("setsUsing: default has a pack rule only when it is on; a set that lists it uses it; retired is in none", () => {
    const sets = SETS.map((s) => ({ ...s, created_at: null }));
    const [email, alv, bsn, old] = rules;
    expect(setsUsing(alv, sets)).toEqual(["Finland"]);
    expect(setsUsing(bsn, sets)).toEqual(["default"]);
    expect(setsUsing(old, sets)).toEqual([]);
    // Unchanged for other rules: off means in no set.
    expect(setsUsing({ ...email, enabled: false }, sets)).toEqual([]);
    expect(setsUsing(email, sets)).toEqual(["default", "Finland"]);
  });
});

describe("Rule sets page with pack rows", () => {
  const renderSets = () =>
    render(
      <MemoryRouter initialEntries={["/rule-sets"]}>
        <RuleSetsInbox />
      </MemoryRouter>,
    );
  const cell = (rule: string, set: string) => screen.findByRole("checkbox", { name: `${rule} in ${set}` }, SLOW);

  it("renders pack rows with their pack id and the right text for an off rule", async () => {
    stubApi(routes());
    renderSets();
    const table = await screen.findByRole("table", {}, SLOW);
    expect(within(table).getByText("country-fi")).toBeInTheDocument();
    // The note is shown once above the table, not on the row.
    expect(within(table).queryByText("Off in the default set; used in the rule sets that include it.")).not.toBeInTheDocument();
    expect(screen.getAllByText("Pack rules that are off are used only in the rule sets that include them.")).toHaveLength(1);
    expect(within(table).getByText("Retired: no longer in any pack, never used.")).toBeInTheDocument();
  });

  it("default shows a pack rule ticked only when it is on; a set that holds it shows the tick", async () => {
    stubApi(routes());
    renderSets();
    expect(await cell("fi.alv", "default")).not.toBeChecked();
    expect(await cell("nl.bsn", "default")).toBeChecked();
    expect(await cell("Email", "default")).toBeChecked();
    expect(await cell("fi.alv", "Finland")).toBeChecked();
    expect(await cell("nl.bsn", "Finland")).not.toBeChecked();
  });

  it("a retired rule cannot be added to a set, but one the set holds can be removed", async () => {
    stubApi(routes());
    renderSets();
    // Finland already holds de.old: the box is enabled and ticked.
    const held = await cell("de.old", "Finland");
    expect(held).toBeChecked();
    expect(held).not.toBeDisabled();
    fireEvent.click(held);
    expect(held).not.toBeChecked();
    // Now it is not held: it cannot be ticked again.
    expect(held).toBeDisabled();
    // Not in default (locked) either.
    expect(await cell("de.old", "default")).not.toBeChecked();
  });
});
