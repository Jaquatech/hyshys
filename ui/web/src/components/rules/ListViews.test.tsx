import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RuleSetsInbox } from "@/components/rule-sets/RuleSetsInbox";
import { RulesInbox } from "./RulesInbox";
import { stubApi, stubResizeObserver, type Reply } from "./test-helpers";
import type { Rule } from "@/lib/types";
import { RULE_SETS_FOLD_KEY, RULES_FOLD_KEY } from "@/lib/use-folded-groups";

// ui14: readable names, groups with folding, the Country and Group selects, the status words and the detail switch.
const pack = (id: number, spec: string, country: string, over: Partial<Rule>): Rule => ({
  id,
  name: spec,
  kind: "builtin",
  pattern: spec,
  label: "VAT",
  enabled: false,
  pack: `country-${country.toLowerCase()}`,
  country,
  category: "VAT",
  retired: false,
  display_name: null,
  title: null,
  ...over,
});

const rules: Rule[] = [
  { id: 1, name: "Email", kind: "builtin", pattern: "email", label: "EMAIL", enabled: true },
  { id: 10, name: "Personal ID (FI)", kind: "builtin", pattern: "hetu", label: "HETU", enabled: true },
  { id: 8, name: "Acme", kind: "keyword", pattern: "Acme", label: "CODENAME", enabled: true },
  pack(20, "fi.hetu", "FI", {
    label: "HETU",
    category: "NATIONAL_ID",
    display_name: "Personal ID (FI)",
    title: "Finnish personal identity code (HETU)",
  }),
  pack(21, "fi.alv", "FI", { display_name: "VAT (FI)", title: "Finnish VAT number (ALV)" }),
  pack(22, "nl.btw", "NL", { display_name: "VAT (NL)", title: "Dutch VAT number (BTW)" }),
  pack(23, "eu.eori", "EU", { label: "EORI", category: "COMPANY_ID", display_name: "Extra long EORI rule name (EU, xxxxxx)", title: "EORI" }),
];

const SETS = [
  { id: 1, name: "default", all_rules: true, rule_ids: [], clients: [], created_at: null },
  { id: 3, name: "Finland", all_rules: false, rule_ids: [21, 22], clients: ["fi-agent"], created_at: null },
];

type Routes = Record<string, (body: unknown) => Reply>;
const routes = (extra: Routes = {}): Routes => ({
  "GET /api/rules": () => ({ status: 200, body: rules }),
  "GET /api/rules/builtin": () => ({ status: 200, body: [] }),
  "GET /api/rule-sets": () => ({ status: 200, body: SETS }),
  "GET /api/clients": () => ({ status: 200, body: [] }),
  ...extra,
});

const SLOW = { timeout: 5000 };

beforeEach(() => {
  stubResizeObserver();
  window.localStorage.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const renderRules = (path = "/rules") =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <RulesInbox />
    </MemoryRouter>,
  );

const listbox = () => screen.findByRole("listbox", { name: "Rule list" }, SLOW);
const rowNames = async () =>
  within(await listbox())
    .queryAllByRole("option")
    .map((o) => o.querySelector("p")?.textContent);
const groupButton = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name},`) });

describe("Rules page: names, filters and folding", () => {
  it("shows the display name, truncated on one line with the full name as tooltip", async () => {
    stubApi(routes());
    renderRules();
    const box = await listbox();
    const long = within(box).getByText("Extra long EORI rule name (EU, xxxxxx)");
    expect(long).toHaveClass("truncate");
    expect(long).toHaveAttribute("title", "Extra long EORI rule name (EU, xxxxxx)");
    expect(within(box).queryByText("fi.alv")).not.toBeInTheDocument();
    // The pack badge stays on the second line of the row.
    const row = long.closest("[role=option]") as HTMLElement;
    expect(within(row).getByText("country-eu")).toBeInTheDocument();
  });

  it("groups People and contact, Company and Your rules, in that order", async () => {
    stubApi(routes());
    renderRules();
    await listbox();
    const groups = screen.getAllByRole("group").filter((g) => g.getAttribute("aria-label") !== "Filter");
    expect(groups.map((g) => g.getAttribute("aria-label"))).toEqual(["People and contact", "Company", "Your rules"]);
    // Sorted by name inside a group; the off twin fi.hetu is hidden.
    expect(await rowNames()).toEqual([
      "Email",
      "Personal ID (FI)",
      "Extra long EORI rule name (EU, xxxxxx)",
      "VAT (FI)",
      "VAT (NL)",
      "Acme",
    ]);
  });

  it("the Country select lists the countries present, with EU, and filters; Group filters too", async () => {
    stubApi(routes());
    renderRules();
    await listbox();
    const country = screen.getByRole("combobox", { name: "Country" });
    expect(within(country).getAllByRole("option").map((o) => o.textContent)).toEqual(["All", "EU", "FI", "NL"]);

    fireEvent.change(country, { target: { value: "FI" } });
    // The built-in hetu counts as FI.
    expect(await rowNames()).toEqual(["Personal ID (FI)", "VAT (FI)"]);

    fireEvent.change(country, { target: { value: "EU" } });
    expect(await rowNames()).toEqual(["Extra long EORI rule name (EU, xxxxxx)"]);

    fireEvent.change(country, { target: { value: "" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Group" }), { target: { value: "company" } });
    expect(await rowNames()).toEqual(["Extra long EORI rule name (EU, xxxxxx)", "VAT (FI)", "VAT (NL)"]);

    // Combined with search and a chip.
    fireEvent.change(screen.getByRole("searchbox", { name: "Search rules" }), { target: { value: "dutch" } });
    expect(await rowNames()).toEqual(["VAT (NL)"]);
  });

  it("searches by title and by spec id; the Packs and Built-in chips differ", async () => {
    stubApi(routes());
    renderRules();
    await listbox();
    const search = screen.getByRole("searchbox", { name: "Search rules" });
    fireEvent.change(search, { target: { value: "identity code" } });
    expect(await rowNames()).toEqual(["Personal ID (FI)"]);
    fireEvent.change(search, { target: { value: "fi.alv" } });
    expect(await rowNames()).toEqual(["VAT (FI)"]);
    fireEvent.change(search, { target: { value: "" } });

    fireEvent.click(screen.getByRole("button", { name: "Packs" }));
    expect(await rowNames()).toEqual(["Personal ID (FI)", "Extra long EORI rule name (EU, xxxxxx)", "VAT (FI)", "VAT (NL)"]);
    fireEvent.click(screen.getByRole("button", { name: "Built-in" }));
    expect(await rowNames()).toEqual(["Email"]);
  });

  it("shows On, In sets and Off as words, and no switch in the rows", async () => {
    stubApi(routes());
    renderRules();
    const box = await listbox();
    // Wait for the rule sets, which "In sets" needs.
    await waitFor(() => expect(within(box).getAllByText("In sets").length).toBe(2));
    expect(within(box).queryByRole("switch")).not.toBeInTheDocument();
    const row = (spec: string) =>
      within(within(box).getByRole("checkbox", { name: `Select ${spec}` }).closest("[role=option]") as HTMLElement);
    expect(row("VAT (FI)").getByText("In sets")).toBeInTheDocument();
    expect(row("Extra long EORI rule name (EU, xxxxxx)").getByText("Off")).toBeInTheDocument();
    expect(row("Email").getByText("On")).toBeInTheDocument();
  });

  it("shows Off for a pack rule when the rule sets cannot be loaded", async () => {
    stubApi(routes({ "GET /api/rule-sets": () => ({ status: 500, body: { error: "down" } }) }));
    renderRules();
    const box = await listbox();
    const row = within(box).getByRole("checkbox", { name: "Select VAT (FI)" }).closest("[role=option]") as HTMLElement;
    await waitFor(() => expect(within(row).getByText("Off")).toBeInTheDocument());
    expect(within(box).queryByText("In sets")).not.toBeInTheDocument();
  });

  it("folds and unfolds a group, remembers it, and shows matches of a search inside a folded group", async () => {
    stubApi(routes());
    const first = renderRules();
    await listbox();
    expect(groupButton("Company")).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(groupButton("Company"));
    expect(groupButton("Company")).toHaveAttribute("aria-expanded", "false");
    expect(await rowNames()).toEqual(["Email", "Personal ID (FI)", "Acme"]);
    expect(window.localStorage.getItem(RULES_FOLD_KEY)).toBe('["company"]');

    // A search shows its matches, folded or not.
    const search = screen.getByRole("searchbox", { name: "Search rules" });
    fireEvent.change(search, { target: { value: "nl.btw" } });
    expect(await rowNames()).toEqual(["VAT (NL)"]);
    fireEvent.change(search, { target: { value: "" } });
    expect(await rowNames()).toEqual(["Email", "Personal ID (FI)", "Acme"]);

    // A new visit still has it folded.
    first.unmount();
    renderRules();
    await listbox();
    expect(groupButton("Company")).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(groupButton("Company"));
    expect(await rowNames()).toHaveLength(6);
    expect(window.localStorage.getItem(RULES_FOLD_KEY)).toBe("[]");
  });

  it("still works when localStorage refuses to read or write", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    stubApi(routes());
    renderRules();
    await listbox();
    fireEvent.click(groupButton("Company"));
    expect(groupButton("Company")).toHaveAttribute("aria-expanded", "false");
    expect(await rowNames()).toHaveLength(3);
  });

  it("the arrow keys skip rules in a folded group", async () => {
    stubApi(routes());
    renderRules("/rules?rule=20");
    const box = await listbox();
    await screen.findByRole("heading", { level: 2, name: "Personal ID (FI)" }, SLOW);
    fireEvent.click(groupButton("Company"));
    fireEvent.keyDown(box, { key: "ArrowDown" });
    // From the last People rule the next shown rule is Acme, not VAT (FI).
    expect(await screen.findByRole("heading", { level: 2, name: "Acme" }, SLOW)).toBeInTheDocument();
  });

  it("detail pane of a pack rule: display name, full title, spec id, and the built-in note", async () => {
    // The twin is on, so it is listed and can be selected.
    stubApi(routes({ "GET /api/rules": () => ({ status: 200, body: rules.map((r) => (r.id === 20 ? { ...r, enabled: true } : r)) }) }));
    renderRules("/rules?rule=20");
    expect(await screen.findByRole("heading", { level: 2, name: "Personal ID (FI)" }, SLOW)).toBeInTheDocument();
    expect(screen.getByText("Finnish personal identity code (HETU)")).toBeInTheDocument();
    expect(screen.getByText("fi.hetu")).toBeInTheDocument();
    expect(
      screen.getByText("Same as the built-in rule; a rule set that has the built-in skips this one."),
    ).toBeInTheDocument();
  });

  it("detail pane of another pack rule has no built-in note", async () => {
    stubApi(routes());
    renderRules("/rules?rule=21");
    expect(await screen.findByRole("heading", { level: 2, name: "VAT (FI)" }, SLOW)).toBeInTheDocument();
    expect(screen.getByText("Finnish VAT number (ALV)")).toBeInTheDocument();
    expect(screen.queryByText(/Same as the built-in rule/)).not.toBeInTheDocument();
  });

  it("switches a pack rule on from the detail pane; the row then says On", async () => {
    stubApi(routes({ "PUT /api/rules/23": () => ({ status: 200, body: { ...rules[6], enabled: true } }) }));
    renderRules("/rules?rule=23");
    const toggle = await screen.findByRole("switch", { name: /^Enabled: Extra long EORI/ }, SLOW);
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "true"));
    const row = within(await listbox())
      .getByRole("checkbox", { name: /^Select Extra long EORI/ })
      .closest("[role=option]") as HTMLElement;
    expect(within(row).getByText("On")).toBeInTheDocument();
  });

  it("bulk Enable and Disable still work on checked rows", async () => {
    const calls = stubApi(
      routes({
        "PUT /api/rules/21": () => ({ status: 200, body: {} }),
        "PUT /api/rules/22": () => ({ status: 200, body: {} }),
      }),
    );
    renderRules();
    await listbox();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select VAT (FI)" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select VAT (NL)" }));
    const bar = screen.getByRole("toolbar", { name: "Bulk actions" });
    fireEvent.click(within(bar).getByRole("button", { name: "Enable" }));
    await screen.findByText("2 of 2 rules enabled.", {}, SLOW);
    const puts = calls.filter((c) => c.method === "PUT");
    expect(puts.map((c) => [c.path, c.body])).toEqual([
      ["/api/rules/21", { enabled: true }],
      ["/api/rules/22", { enabled: true }],
    ]);
    const nl = within(await listbox()).getByRole("checkbox", { name: "Select VAT (NL)" }).closest("[role=option]") as HTMLElement;
    expect(within(nl).getByText("On")).toBeInTheDocument();
    fireEvent.click(within(bar).getByRole("button", { name: "Disable" }));
    await screen.findByText("2 of 2 rules disabled.", {}, SLOW);
  });

  it("select all only takes the rows on screen, not a folded group", async () => {
    stubApi(routes());
    renderRules();
    await listbox();
    fireEvent.click(groupButton("Company"));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all visible rules" }));
    expect(screen.getByRole("toolbar", { name: "Bulk actions" })).toHaveTextContent("3 selected");
  });
});

describe("Rule sets page: names, filters and folding", () => {
  const renderSets = () =>
    render(
      <MemoryRouter initialEntries={["/rule-sets"]}>
        <RuleSetsInbox />
      </MemoryRouter>,
    );
  const cell = (rule: string, set: string) => screen.findByRole("checkbox", { name: `${rule} in ${set}` }, SLOW);

  it("groups the rows, names them with the display name and filters with the selects and search", async () => {
    stubApi(routes());
    renderSets();
    const table = await screen.findByRole("table", {}, SLOW);
    await cell("VAT (FI)", "Finland");
    const rowHeads = () => within(table).getAllByRole("rowheader").map((h) => h.querySelector("span")?.textContent);
    expect(rowHeads()).toEqual([
      "Email",
      "Personal ID (FI)",
      "Extra long EORI rule name (EU, xxxxxx)",
      "VAT (FI)",
      "VAT (NL)",
      "Acme",
    ]);
    fireEvent.change(screen.getByRole("combobox", { name: "Country" }), { target: { value: "NL" } });
    expect(rowHeads()).toEqual(["VAT (NL)"]);
    fireEvent.change(screen.getByRole("combobox", { name: "Country" }), { target: { value: "" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Group" }), { target: { value: "custom" } });
    expect(rowHeads()).toEqual(["Acme"]);
    fireEvent.change(screen.getByRole("combobox", { name: "Group" }), { target: { value: "" } });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search rules" }), { target: { value: "fi.alv" } });
    expect(rowHeads()).toEqual(["VAT (FI)"]);
  });

  it("folds a group, remembers it, and shows search matches inside it", async () => {
    stubApi(routes());
    renderSets();
    await cell("VAT (FI)", "Finland");
    fireEvent.click(groupButton("Company"));
    expect(screen.queryByRole("checkbox", { name: "VAT (FI) in Finland" })).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Email in Finland" })).toBeInTheDocument();
    expect(window.localStorage.getItem(RULE_SETS_FOLD_KEY)).toBe('["company"]');
    fireEvent.change(screen.getByRole("searchbox", { name: "Search rules" }), { target: { value: "fi.alv" } });
    expect(await cell("VAT (FI)", "Finland")).toBeChecked();
  });

  it("saving with a filter active keeps the memberships of the hidden rules", async () => {
    const calls = stubApi(
      routes({
        "PUT /api/rule-sets/3": () => ({
          status: 200,
          body: { ...SETS[1], rule_ids: [22], moved: [] },
        }),
      }),
    );
    renderSets();
    await cell("VAT (FI)", "Finland");
    // Show only Finnish rules: the Dutch one (a member of Finland) is hidden.
    fireEvent.change(screen.getByRole("combobox", { name: "Country" }), { target: { value: "FI" } });
    expect(screen.queryByRole("checkbox", { name: "VAT (NL) in Finland" })).not.toBeInTheDocument();
    fireEvent.click(await cell("VAT (FI)", "Finland"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true), SLOW);
    const put = calls.find((c) => c.method === "PUT")!;
    expect(put.path).toBe("/api/rule-sets/3");
    // 21 was unticked; 22 (nl.btw) was hidden by the filter and stays a member.
    expect(put.body).toEqual({ name: "Finland", rule_ids: [22], clients: ["fi-agent"] });
  });
});
