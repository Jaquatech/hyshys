import { describe, expect, it } from "vitest";
import {
  addClient,
  assignClient,
  buildBody,
  buildColumns,
  changesLabel,
  clientError,
  countChanges,
  deleteDescription,
  draftFromSet,
  isDirty,
  nameError,
  newKey,
  orderSets,
  planProblem,
  renameSet,
  savePlan,
  setKey,
  suggestions,
  toggleRule,
  unassignClient,
  type Drafts,
} from "./rule-set-model";
import type { RuleSet } from "@/lib/api-rule-sets";

const base: RuleSet = {
  id: 2,
  name: "Ops",
  all_rules: false,
  rule_ids: [9, 1],
  clients: ["web", "agentdesk"],
  created_at: "2026-11-02 10:00:00",
};

describe("name and client checks", () => {
  it("accepts the server's name rules and refuses the rest", () => {
    expect(nameError("Support team_1.a-b")).toBeNull();
    expect(nameError("x".repeat(64))).toBeNull();
    expect(nameError("")).not.toBeNull();
    expect(nameError("x".repeat(65))).not.toBeNull();
    expect(nameError(" padded")).not.toBeNull();
    expect(nameError("trailing ")).not.toBeNull();
    expect(nameError("a/b")).not.toBeNull();
    expect(nameError("Default")).toBe("The name default is reserved.");
  });

  it("accepts client names of letters, digits, dot, underscore and dash only", () => {
    expect(clientError("agent-desk.01_x")).toBeNull();
    expect(clientError("agent desk")).not.toBeNull();
    expect(clientError("")).not.toBeNull();
    expect(clientError("x".repeat(65))).not.toBeNull();
  });
});

describe("draft and body", () => {
  it("sorts the draft and sends rule ids and clients in order", () => {
    const draft = draftFromSet(base);
    expect(draft).toEqual({ name: "Ops", ruleIds: [1, 9], clients: ["agentdesk", "web"] });
    expect(buildBody(draft, base)).toEqual({ name: "Ops", rule_ids: [1, 9], clients: ["agentdesk", "web"] });
  });

  it("the default set sends only its clients", () => {
    const def: RuleSet = { id: 1, name: "default", all_rules: true, rule_ids: [], clients: [], created_at: null };
    expect(buildBody({ name: "default", ruleIds: [], clients: ["cli"] }, def)).toEqual({ clients: ["cli"] });
  });

  it("is dirty only when something differs, regardless of order", () => {
    const draft = draftFromSet(base);
    expect(isDirty(draft, base)).toBe(false);
    expect(isDirty({ ...draft, ruleIds: [1] }, base)).toBe(true);
    expect(isDirty({ ...draft, name: "Ops 2" }, base)).toBe(true);
    expect(isDirty({ ...draft, clients: ["web"] }, base)).toBe(true);
    expect(isDirty({ ...draft, clients: ["web", "agentdesk"] }, base)).toBe(false);
  });

  it("a new set is dirty once it has a name", () => {
    expect(isDirty({ name: "", ruleIds: [], clients: [] }, null)).toBe(false);
    expect(isDirty({ name: "New", ruleIds: [], clients: [] }, null)).toBe(true);
  });
});

describe("clients and sets", () => {
  it("adds valid clients once, trimmed and sorted; ignores invalid ones", () => {
    expect(addClient(["web"], " agentdesk ")).toEqual(["agentdesk", "web"]);
    expect(addClient(["web"], "web")).toEqual(["web"]);
    expect(addClient(["web"], "bad name")).toEqual(["web"]);
    expect(addClient(["web"], "   ")).toEqual(["web"]);
  });

  it("suggests known clients not yet in the draft", () => {
    const known = [
      { name: "agentdesk", rule_set_id: 2, last_seen: null },
      { name: "cli", rule_set_id: null, last_seen: null },
    ];
    expect(suggestions(known, ["agentdesk"])).toEqual(["cli"]);
  });

  it("orders the default first, then by name", () => {
    const def: RuleSet = { id: 1, name: "default", all_rules: true, rule_ids: [], clients: [], created_at: null };
    const beta = { ...base, id: 3, name: "beta" };
    const alpha = { ...base, id: 4, name: "Alpha" };
    expect(orderSets([beta, base, def, alpha]).map((s) => s.name)).toEqual(["default", "Alpha", "beta", "Ops"]);
  });

  it("addresses a default row without an id as default", () => {
    expect(setKey({ id: null, name: "default" })).toBe("default");
    expect(setKey(base)).toBe("2");
  });

  it("names the clients that fall back to default on delete", () => {
    expect(deleteDescription({ ...base, clients: [] })).toContain("No client is assigned");
    expect(deleteDescription(base)).toContain("web, agentdesk will fall back to default");
  });
});

describe("matrix drafts", () => {
  const def: RuleSet = { id: 1, name: "default", all_rules: true, rule_ids: [], clients: ["cli"], created_at: null };
  const support: RuleSet = { id: 3, name: "Support", all_rules: false, rule_ids: [1], clients: ["web"], created_at: null };
  const sets = [support, def, base];
  const cols = (drafts: Drafts = {}, newKeys: string[] = []) => buildColumns(sets, drafts, newKeys);

  it("lists default first, then the sets by name, then new columns", () => {
    expect(cols({}, [newKey(1)]).map((c) => c.key)).toEqual(["1", "2", "3", "new-1"]);
  });

  it("toggling a cell edits only that set; the default column never changes", () => {
    const drafts = toggleRule(cols(), {}, "3", 9);
    expect(drafts).toEqual({ "3": { name: "Support", ruleIds: [1, 9], clients: ["web"] } });
    expect(toggleRule(cols(drafts), drafts, "3", 1)["3"].ruleIds).toEqual([9]);
    expect(toggleRule(cols(), {}, "1", 9)).toEqual({});
  });

  it("moves a client: adding it to a set takes it out of the others", () => {
    const drafts = assignClient(cols(), {}, "3", "agentdesk");
    expect(drafts["3"].clients).toEqual(["agentdesk", "web"]);
    expect(drafts["2"].clients).toEqual(["web"]);
    expect(assignClient(cols(), {}, "3", "bad name")).toEqual({});
  });

  it("counts single edits: rules, clients and a rename; a new column is one", () => {
    expect(countChanges(cols())).toBe(0);
    let drafts = toggleRule(cols(), {}, "3", 9);
    drafts = unassignClient(cols(drafts), drafts, "3", "web");
    drafts = renameSet(cols(drafts), drafts, "3", "Help");
    expect(countChanges(cols(drafts))).toBe(3);
    expect(countChanges(cols(drafts, [newKey(1)]))).toBe(4);
    expect(changesLabel(1)).toBe("1 change");
    expect(changesLabel(3)).toBe("3 changes");
  });

  it("plans one request per changed set: PUT bodies as the editor sent them, creates last", () => {
    let drafts = toggleRule(cols(), {}, "3", 9);
    drafts = assignClient(cols(drafts), drafts, "1", "agentdesk");
    drafts = { ...drafts, "new-1": { name: "Dev", ruleIds: [1], clients: [] } };
    expect(savePlan(cols(drafts, [newKey(1)]))).toEqual([
      { key: "1", id: 1, name: "default", body: { clients: ["agentdesk", "cli"] } },
      { key: "2", id: 2, name: "Ops", body: { name: "Ops", rule_ids: [1, 9], clients: ["web"] } },
      { key: "3", id: 3, name: "Support", body: { name: "Support", rule_ids: [1, 9], clients: ["web"] } },
      { key: "new-1", id: null, name: "Dev", body: { name: "Dev", rule_ids: [1], clients: [] } },
    ]);
    expect(savePlan(cols())).toEqual([]);
  });

  it("refuses a missing, reserved or repeated name", () => {
    expect(planProblem(cols())).toBeNull();
    expect(planProblem(cols({}, [newKey(1)]))).toBe("Give the new rule set a name.");
    const named = (name: string) => cols({ "new-1": { name, ruleIds: [], clients: [] } }, [newKey(1)]);
    expect(planProblem(named("default"))).toBe("The name default is reserved.");
    expect(planProblem(named("support"))).toBe("There is already a rule set named support.");
    expect(planProblem(named("Dev"))).toBeNull();
  });
});
