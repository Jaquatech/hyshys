import { describe, expect, it } from "vitest";
import {
  addClient,
  buildBody,
  clientError,
  deleteDescription,
  draftFromSet,
  isDirty,
  nameError,
  orderSets,
  setKey,
  suggestions,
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
