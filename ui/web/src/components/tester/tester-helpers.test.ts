import { describe, expect, it } from "vitest";
import type { RuleSet } from "@/lib/api-rule-sets";
import { buildRequest, formatNanos, setLabel, setValue } from "@/lib/api-tester";
import { newDraftRule, type DraftRule } from "@/lib/tester";
import type { Rule } from "@/lib/types";

describe("formatNanos", () => {
  it.each([
    [412, "412 ns"],
    [12_400, "12.4 µs"],
    [1_250_000, "1.25 ms"],
    [0, "-"],
    [undefined, "-"],
    [null, "-"],
  ])("formats %s as %s", (nanos, want) => {
    expect(formatNanos(nanos)).toBe(want);
  });
});

describe("buildRequest", () => {
  const filled: DraftRule = { ...newDraftRule(), name: "", pattern: "x+", label: "X" };

  it("sends only the text and the set id without drafts", () => {
    expect(buildRequest("hi", 7, [newDraftRule()])).toEqual({ text: "hi", rule_set_id: 7 });
  });

  it("sends no set id for the default rules", () => {
    expect(buildRequest("hi", null, [])).toEqual({ text: "hi" });
  });

  it("puts drafts in rules with include_saved, dropping drafts without a pattern", () => {
    expect(buildRequest("hi", 7, [newDraftRule(), filled])).toEqual({
      text: "hi",
      rule_set_id: 7,
      rules: [{ name: "X", kind: "regex", pattern: "x+", label: "X" }],
      include_saved: true,
    });
  });
});

describe("setLabel and setValue", () => {
  const rules: Rule[] = [
    { id: 1, name: "Email", kind: "builtin", pattern: "email", label: "EMAIL", enabled: true },
    { id: 2, name: "IBAN", kind: "builtin", pattern: "iban", label: "IBAN", enabled: true },
    { id: 3, name: "Off", kind: "regex", pattern: "x", label: "X", enabled: false },
  ];
  const base: RuleSet = { id: 5, name: "dev", all_rules: false, rule_ids: [1, 3], clients: [], created_at: null };

  it("counts enabled rules of the set, or all enabled rules for all_rules", () => {
    expect(setLabel(base, rules)).toBe("dev (1 rule)");
    expect(setLabel({ ...base, name: "default", all_rules: true }, rules)).toBe("default (2 rules)");
  });

  it("is just the name without the rule list", () => {
    expect(setLabel(base, null)).toBe("dev");
  });

  it("uses 'default' as the value of a set without an id", () => {
    expect(setValue(base)).toBe("5");
    expect(setValue({ ...base, id: null })).toBe("default");
  });
});
