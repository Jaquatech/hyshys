import { describe, expect, it } from "vitest";
import { buildRunRules, enginePriority, formatNanos, type BuiltinRule } from "@/lib/api-tester";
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

describe("enginePriority", () => {
  const builtins: BuiltinRule[] = [
    { name: "email", label: "EMAIL", pattern: "x", validated: false },
    { name: "iban", label: "IBAN", pattern: "y", validated: true },
  ];

  it("orders keyword, regex, then built-ins by the built-in list, custom rules by id", () => {
    const rules: Rule[] = [
      { id: 9, name: "Iban", kind: "builtin", pattern: "iban", label: "IBAN", enabled: true },
      { id: 7, name: "Regex B", kind: "regex", pattern: "b", label: "B", enabled: true },
      { id: 8, name: "Keyword", kind: "keyword", pattern: "k", label: "K", enabled: true },
      { id: 6, name: "Regex A", kind: "regex", pattern: "a", label: "A", enabled: true },
      { id: 5, name: "Email", kind: "builtin", pattern: "email", label: "EMAIL", enabled: true },
    ];

    expect(enginePriority(rules, builtins).map((r) => r.name)).toEqual([
      "Keyword",
      "Regex A",
      "Regex B",
      "Email",
      "Iban",
    ]);
  });
});

describe("buildRunRules", () => {
  it("puts the drafts first, drops drafts without a pattern, and sends built-ins as kind builtin", () => {
    const filled: DraftRule = { ...newDraftRule(), name: "", pattern: "x+", label: "X" };
    const empty = newDraftRule();
    const saved: Rule[] = [{ id: 1, name: "Email", kind: "builtin", pattern: "email", label: "EMAIL", enabled: true }];

    expect(buildRunRules([empty, filled], saved)).toEqual([
      { name: "X", kind: "regex", pattern: "x+", label: "X" },
      { name: "Email", kind: "builtin", pattern: "email", label: "EMAIL" },
    ]);
  });
});
