import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RuleSetsInbox } from "@/components/rule-sets/RuleSetsInbox";
import { findTwins, filterRules, hiddenTwinIds, setMemberships, type ViewContext } from "./rule-inbox";
import { RulesInbox } from "./RulesInbox";
import { stubApi, stubResizeObserver, type Reply } from "./test-helpers";
import type { Rule } from "@/lib/types";

// ui15: order by name inside groups, no hit chart, Active and Off chips, the pack twins of built-in rules.
const builtin = (id: number, name: string, pattern: string, label: string, over: Partial<Rule> = {}): Rule => ({
  id,
  name,
  kind: "builtin",
  pattern,
  label,
  enabled: true,
  ...over,
});
const pack = (id: number, spec: string, over: Partial<Rule>): Rule => ({
  id,
  name: spec,
  kind: "builtin",
  pattern: spec,
  label: "VAT",
  enabled: false,
  pack: "country-fi",
  country: "FI",
  category: "VAT",
  retired: false,
  display_name: null,
  title: null,
  ...over,
});

const hetu = builtin(10, "Personal ID (FI)", "hetu", "HETU");
const ytunnus = builtin(11, "Business ID (FI)", "ytunnus", "YTUNNUS");
const twinHetu = (over: Partial<Rule> = {}) =>
  pack(20, "fi.hetu", { label: "HETU", display_name: "Personal ID (FI)", title: "Finnish personal identity code", ...over });
const alv = pack(21, "fi.alv", { display_name: "VAT (FI)", title: "Finnish VAT number" });
const old = pack(22, "fi.old", { display_name: "Old (FI)", retired: true });
const email = builtin(1, "Email", "email", "EMAIL");
const zed = builtin(2, "zebra card", "card", "CARD", { enabled: false });
const alpha = builtin(3, "Alpha card", "iban", "IBAN", { id: 3 });

const SET_DEFAULT = { id: 1, name: "default", all_rules: true, rule_ids: [], clients: [], created_at: null };
const finland = (ids: number[]) => ({ id: 3, name: "Finland", all_rules: false, rule_ids: ids, clients: ["fi-agent"], created_at: null });

type Routes = Record<string, (body: unknown) => Reply>;
const routes = (list: Rule[], sets: unknown[] = [SET_DEFAULT], extra: Routes = {}): Routes => ({
  "GET /api/rules": () => ({ status: 200, body: list }),
  "GET /api/rules/builtin": () => ({ status: 200, body: [] }),
  "GET /api/rule-sets": () => ({ status: 200, body: sets }),
  "GET /api/clients": () => ({ status: 200, body: [] }),
  ...extra,
});

const SLOW = { timeout: 5000 };
beforeEach(() => {
  stubResizeObserver();
  window.localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

const renderRules = (path = "/rules") =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <RulesInbox />
    </MemoryRouter>,
  );
const renderSets = () =>
  render(
    <MemoryRouter initialEntries={["/rule-sets"]}>
      <RuleSetsInbox />
    </MemoryRouter>,
  );
const listbox = () => screen.findByRole("listbox", { name: "Rule list" }, SLOW);
const rowNames = async () =>
  within(await listbox())
    .queryAllByRole("option")
    .map((o) => o.querySelector("p")?.textContent);
const row = async (name: string) =>
  within(await listbox()).getByRole("checkbox", { name: `Select ${name}` }).closest("[role=option]") as HTMLElement;
const chip = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("order inside a group", () => {
  const list = [zed, email, alpha];

  it("sorts rows by name, case-insensitive, on the Rules page, and the arrow keys follow", async () => {
    // zed is Money (CARD), alpha is Money (IBAN): sorted Alpha, zebra. Email is People.
    stubApi(routes(list));
    renderRules("/rules?rule=3");
    const box = await listbox();
    expect(await rowNames()).toEqual(["Email", "Alpha card", "zebra card"]);
    await screen.findByRole("heading", { level: 2, name: "Alpha card" }, SLOW);
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(await screen.findByRole("heading", { level: 2, name: "zebra card" }, SLOW)).toBeInTheDocument();
    fireEvent.keyDown(box, { key: "ArrowUp" });
    fireEvent.keyDown(box, { key: "ArrowUp" });
    expect(await screen.findByRole("heading", { level: 2, name: "Email" }, SLOW)).toBeInTheDocument();
  });

  it("selects the first row on screen by default", async () => {
    stubApi(routes(list));
    renderRules();
    expect(await screen.findByRole("heading", { level: 2, name: "Email" }, SLOW)).toBeInTheDocument();
  });

  it("sorts rows by name on the Rule sets page", async () => {
    stubApi(routes(list));
    renderSets();
    const table = await screen.findByRole("table", {}, SLOW);
    await screen.findByRole("checkbox", { name: "Alpha card in default" }, SLOW);
    expect(within(table).getAllByRole("rowheader").map((h) => h.querySelector("span")?.textContent)).toEqual([
      "Email",
      "Alpha card",
      "zebra card",
    ]);
  });
});

describe("Rules page: rows and chips", () => {
  it("has no hit chart in a row, and keeps the group heading count", async () => {
    stubApi(
      routes([email], [SET_DEFAULT], { "GET /api/rules/hits": () => ({ status: 200, body: { hours: 24, hits: { email: [1, 2, 3] } } }) }),
    );
    renderRules();
    const box = await listbox();
    expect(within(box).queryByRole("img")).not.toBeInTheDocument();
    expect(within(box).getByText("<EMAIL_1>")).toBeInTheDocument();
  });

  it("Active shows On and In sets rows; Off shows Off and Retired rows", async () => {
    const list = [email, zed, alv, pack(23, "fi.vat2", { display_name: "VAT 2 (FI)" }), old];
    stubApi(routes(list, [SET_DEFAULT, finland([21])]));
    renderRules();
    await waitFor(async () => expect(within(await row("VAT (FI)")).getByText("In sets")).toBeInTheDocument(), SLOW);
    expect(within(await row("Old (FI)")).getByText("Retired")).toBeInTheDocument();
    chip("Active");
    expect(await rowNames()).toEqual(["Email", "VAT (FI)"]);
    chip("Off");
    expect(await rowNames()).toEqual(["zebra card", "Old (FI)", "VAT 2 (FI)"]);
  });

  it("counts an off pack rule as Off while the rule sets are not loaded", async () => {
    stubApi(routes([email, alv], [], { "GET /api/rule-sets": () => ({ status: 500, body: { error: "down" } }) }));
    renderRules();
    await listbox();
    chip("Off");
    expect(await rowNames()).toEqual(["VAT (FI)"]);
    chip("Active");
    expect(await rowNames()).toEqual(["Email"]);
  });
});

describe("pack twins of built-in rules (Rules page)", () => {
  const base = [email, hetu, ytunnus, alv];
  const withTwin = (over: Partial<Rule> = {}, extra: Rule[] = []) => [...base, twinHetu(over), pack(23, "fi.ytunnus", { label: "YTUNNUS", display_name: "Business ID (FI)" }), ...extra];

  it("shows the pack id as the badge, under Packs and not under Built-in, and finds it by spec id", async () => {
    stubApi(routes(withTwin()));
    renderRules();
    // Hidden twins: only one Personal ID row, one Business ID row.
    expect(await rowNames()).toEqual(["Email", "Personal ID (FI)", "VAT (FI)", "Business ID (FI)"]);
    expect(within(await row("Personal ID (FI)")).getByText("country-fi")).toBeInTheDocument();
    expect(within(await row("Email")).getByText("built-in")).toBeInTheDocument();

    chip("Packs");
    expect(await rowNames()).toEqual(["Personal ID (FI)", "VAT (FI)", "Business ID (FI)"]);
    chip("Built-in");
    expect(await rowNames()).toEqual(["Email"]);
    chip("All");

    const search = screen.getByRole("searchbox", { name: "Search rules" });
    fireEvent.change(search, { target: { value: "fi.hetu" } });
    expect(await rowNames()).toEqual(["Personal ID (FI)"]);
    fireEvent.change(search, { target: { value: "personal identity" } });
    expect(await rowNames()).toEqual(["Personal ID (FI)"]);
    fireEvent.change(search, { target: { value: "country-fi" } });
    expect(await rowNames()).toEqual(["Personal ID (FI)", "Business ID (FI)"]);
    // The country select still includes it.
    fireEvent.change(search, { target: { value: "" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Country" }), { target: { value: "FI" } });
    expect(await rowNames()).toEqual(["Personal ID (FI)", "VAT (FI)", "Business ID (FI)"]);
  });

  it("the detail pane says Detector, the pack id; everything else is the built-in's", async () => {
    stubApi(routes(withTwin()));
    renderRules("/rules?rule=10");
    expect(await screen.findByRole("heading", { level: 2, name: "Personal ID (FI)" }, SLOW)).toBeInTheDocument();
    expect(screen.getByText(/^Detector · country-fi$/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Duplicate as custom rule" })).toBeInTheDocument();
  });

  it("a link to a hidden twin selects the built-in rule", async () => {
    stubApi(routes(withTwin()));
    renderRules("/rules?rule=20");
    expect(await screen.findByText(/^Detector · country-fi$/, {}, SLOW)).toBeInTheDocument();
    expect(screen.queryByText(/^Pack rule/)).not.toBeInTheDocument();
  });

  it("a twin that is on is listed", async () => {
    stubApi(routes(withTwin({ enabled: true })));
    renderRules();
    expect(await rowNames()).toEqual(["Email", "Personal ID (FI)", "Personal ID (FI)", "VAT (FI)", "Business ID (FI)"]);
  });

  it("a twin that a rule set other than default holds is listed, with In sets", async () => {
    stubApi(routes(withTwin(), [SET_DEFAULT, finland([20])]));
    renderRules();
    await waitFor(async () => expect(await rowNames()).toHaveLength(5), SLOW);
  });

  it("a twin that only the default set lists stays hidden", async () => {
    stubApi(routes(withTwin(), [{ ...SET_DEFAULT, rule_ids: [20] }]));
    renderRules();
    expect(await rowNames()).toHaveLength(4);
  });

  it("select all and the group count leave hidden twins out", async () => {
    stubApi(routes(withTwin()));
    renderRules();
    await listbox();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all visible rules" }));
    expect(screen.getByRole("toolbar", { name: "Bulk actions" })).toHaveTextContent("4 selected");
    expect(screen.getByRole("button", { name: /^People and contact, 2 rules$/ })).toBeInTheDocument();
  });

  it("without pack rows the built-ins look as before", async () => {
    stubApi(routes([email, hetu, ytunnus]));
    renderRules();
    expect(await rowNames()).toEqual(["Email", "Personal ID (FI)", "Business ID (FI)"]);
    expect(within(await row("Personal ID (FI)")).getByText("built-in")).toBeInTheDocument();
    chip("Built-in");
    expect(await rowNames()).toHaveLength(3);
  });
});

describe("pack twins of built-in rules (Rule sets page)", () => {
  const base = [email, hetu, twinHetu(), alv];
  const heads = (table: HTMLElement) => within(table).getAllByRole("rowheader").map((h) => h.querySelector("span")?.textContent);

  it("hides an off twin, shows the pack id on the built-in, and notes pack rules once", async () => {
    stubApi(routes(base));
    renderSets();
    const table = await screen.findByRole("table", {}, SLOW);
    await screen.findByRole("checkbox", { name: "VAT (FI) in default" }, SLOW);
    expect(heads(table)).toEqual(["Email", "Personal ID (FI)", "VAT (FI)"]);
    const hetuHead = within(table).getAllByRole("rowheader")[1];
    expect(within(hetuHead).getByText("country-fi")).toBeInTheDocument();
    expect(screen.getAllByText("Pack rules that are off are used only in the rule sets that include them.")).toHaveLength(1);
    expect(screen.queryByText("Off in the default set; used in the rule sets that include it.")).not.toBeInTheDocument();
    // Searching for the spec id finds the built-in rule.
    fireEvent.change(screen.getByRole("searchbox", { name: "Search rules" }), { target: { value: "fi.hetu" } });
    expect(heads(table)).toEqual(["Personal ID (FI)"]);
  });

  it("shows no note without pack rules", async () => {
    stubApi(routes([email, hetu]));
    renderSets();
    await screen.findByRole("table", {}, SLOW);
    expect(screen.queryByText(/Pack rules that are off/)).not.toBeInTheDocument();
  });

  it("shows a twin that is on or held by a saved set; an unticked one stays until saved", async () => {
    stubApi(routes(base, [SET_DEFAULT, finland([20])]));
    renderSets();
    const table = await screen.findByRole("table", {}, SLOW);
    await screen.findAllByRole("checkbox", { name: "Personal ID (FI) in Finland" }, SLOW);
    expect(heads(table)).toHaveLength(4);
    // The twin row is the second "Personal ID (FI)" row; untick it: it stays until the change is saved.
    const boxes = screen.getAllByRole("checkbox", { name: "Personal ID (FI) in Finland" });
    expect(boxes).toHaveLength(2);
    fireEvent.click(boxes[1]);
    expect(heads(table)).toHaveLength(4);
  });

  it("shows a twin that is switched on", async () => {
    stubApi(routes([email, hetu, twinHetu({ enabled: true })]));
    renderSets();
    const table = await screen.findByRole("table", {}, SLOW);
    await screen.findByRole("checkbox", { name: "Email in default" }, SLOW);
    expect(heads(table)).toEqual(["Email", "Personal ID (FI)", "Personal ID (FI)"]);
  });

  it("saving keeps the memberships of a hidden twin", async () => {
    const calls = stubApi(
      routes([email, hetu, twinHetu(), alv], [SET_DEFAULT, { ...finland([21, 20]), rule_ids: [21, 20] }], {
        "PUT /api/rule-sets/3": () => ({ status: 200, body: { ...finland([20]), moved: [] } }),
      }),
    );
    // 20 is held by Finland, so it is listed; hide it by a search and save another change.
    renderSets();
    await screen.findByRole("table", {}, SLOW);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search rules" }), { target: { value: "email" } });
    fireEvent.click(await screen.findByRole("checkbox", { name: "Email in Finland" }, SLOW));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true), SLOW);
    const put = calls.find((c) => c.method === "PUT")!;
    expect((put.body as { rule_ids: number[] }).rule_ids.sort()).toEqual([1, 20, 21]);
  });
});

describe("twin helpers", () => {
  const all = [email, hetu, ytunnus, twinHetu(), pack(23, "fi.ytunnus", { display_name: "Business ID (FI)" }), alv];

  it("pairs by list name, derived from the data", () => {
    const twins = findTwins(all);
    expect([...twins.entries()].map(([b, t]) => [b, t.id])).toEqual([
      [10, 20],
      [11, 23],
    ]);
    expect(findTwins([email, hetu]).size).toBe(0);
  });

  it("hides off twins unless a non-default set holds them or they are on", () => {
    const twins = findTwins(all);
    expect([...hiddenTwinIds(twins, [])].sort()).toEqual([20, 23]);
    expect([...hiddenTwinIds(twins, [[20]])]).toEqual([23]);
    expect(setMemberships([{ name: "default", rule_ids: [20] }, { name: "x", rule_ids: [23] }])).toEqual([[23]]);
    expect(setMemberships(null)).toEqual([]);
  });

  it("Active and Off use the status label", () => {
    const ctx: ViewContext = { twins: findTwins(all), sets: [{ name: "x", rule_ids: [21] }] };
    expect(filterRules(all, "active", "", undefined, ctx).map((r) => r.id)).toEqual([1, 10, 11, 21]);
    expect(filterRules(all, "off", "", undefined, ctx).map((r) => r.id)).toEqual([20, 23]);
  });
});
