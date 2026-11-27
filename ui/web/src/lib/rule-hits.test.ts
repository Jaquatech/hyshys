import { describe, expect, it } from "vitest";
import { displayOrder, groupRules, hitKey, placeholderExample, sparklinePoints, totalHits } from "./rule-hits";
import type { Rule } from "@/lib/types";

const rule = (id: number, name: string, label: string, kind: Rule["kind"] = "builtin"): Rule => ({
  id,
  name,
  kind,
  pattern: name,
  label,
  enabled: true,
});

const rules = [
  rule(8, "Acme", "CODENAME", "keyword"),
  rule(1, "Email", "EMAIL"),
  rule(2, "Card", "CARD"),
  rule(3, "Phone", "PHONE"),
];

describe("rule hits helpers", () => {
  it("sums a series and treats a missing one as zero", () => {
    expect(totalHits([1, 2, 3])).toBe(6);
    expect(totalHits(undefined)).toBe(0);
  });

  it("groups by the label's group in the Overview order and totals the hits per group", () => {
    const groups = groupRules(rules, { Email: [1, 2], Phone: [4], Card: [0, 0], Acme: [7] });
    expect(groups.map((g) => [g.group.id, g.rules.map((r) => r.name), g.hits])).toEqual([
      ["people", ["Email", "Phone"], 7],
      ["money", ["Card"], 0],
      ["custom", ["Acme"], 7],
    ]);
  });

  it("keys a built-in by its engine name (pattern) and a custom rule by its name", () => {
    const email: Rule = { id: 1, name: "Email address", kind: "builtin", pattern: "email", label: "EMAIL", enabled: true };
    const custom: Rule = { id: 9, name: "Project codes", kind: "regex", pattern: "PROJ-\\d+", label: "PROJECT", enabled: true };
    expect(hitKey(email)).toBe("email");
    expect(hitKey(custom)).toBe("Project codes");
    const groups = groupRules([email, custom], { email: [1, 2], "Project codes": [4] });
    expect(groups.map((g) => [g.group.id, g.hits])).toEqual([
      ["people", 3],
      ["custom", 4],
    ]);
  });

  it("leaves out groups without rules and gives the flat display order", () => {
    expect(groupRules([rules[0]], {}).map((g) => g.group.id)).toEqual(["custom"]);
    expect(displayOrder(rules).map((r) => r.name)).toEqual(["Email", "Phone", "Card", "Acme"]);
  });

  it("draws the highest value at the top and zero at the bottom", () => {
    expect(sparklinePoints([0, 5, 10], 100, 22)).toBe("0.0,21.0 50.0,11.0 100.0,1.0");
    expect(sparklinePoints([0, 0], 10, 22)).toBe("0.0,21.0 10.0,21.0");
  });

  it("draws one value or none as a flat line", () => {
    expect(sparklinePoints([3], 10, 22).split(" ")).toHaveLength(2);
    expect(sparklinePoints([], 10, 22)).toBe("0.0,21.0 10.0,21.0");
  });

  it("shows the placeholder in the default format", () => {
    expect(placeholderExample("EMAIL")).toBe("<EMAIL_1>");
  });
});
