import { describe, expect, it } from "vitest";
import { copyName, isNameConflict } from "@/lib/api-rules";
import { ApiError } from "@/lib/api";
import { NAME_MAX } from "@/lib/rulebuilder";
import type { Rule } from "@/lib/types";
import { filterRules, parseRuleId, ruleProblem, sortRules } from "./rule-inbox";

const rules: Rule[] = [
  { id: 1, name: "Email", kind: "builtin", pattern: "email", label: "EMAIL", enabled: true },
  { id: 9, name: "Project codes", kind: "regex", pattern: "PROJ-\\d{4}", label: "PROJECT", enabled: false },
  { id: 8, name: "Acme", kind: "keyword", pattern: "Acme", label: "CODENAME", enabled: true },
  { id: 3, name: "Older regex", kind: "regex", pattern: "ID-\\d+", label: "ID", enabled: true },
];

describe("sortRules", () => {
  it("orders keyword, regex, then built-in, each by id", () => {
    expect(sortRules(rules).map((r) => r.name)).toEqual(["Acme", "Older regex", "Project codes", "Email"]);
  });
});

describe("filterRules", () => {
  it.each([
    ["all", "", ["Acme", "Older regex", "Project codes", "Email"]],
    ["custom", "", ["Acme", "Older regex", "Project codes"]],
    ["builtin", "", ["Email"]],
    ["off", "", ["Project codes"]],
    ["active", "", ["Acme", "Older regex", "Email"]],
    ["all", "  CODE ", ["Acme", "Project codes"]],
    ["all", "email", ["Email"]],
    ["custom", "proj-", ["Project codes"]],
  ] as const)("filter %s with query %j", (filter, query, expected) => {
    expect(filterRules(sortRules(rules), filter, query).map((r) => r.name)).toEqual(expected);
  });
});

describe("parseRuleId", () => {
  it.each([
    [null, null],
    ["", null],
    ["12", 12],
    ["12a", null],
    ["-1", null],
  ])("parses %j as %j", (input, expected) => {
    expect(parseRuleId(input)).toBe(expected);
  });
});

describe("ruleProblem", () => {
  const good = { name: "Project codes", kind: "regex" as const, pattern: "PROJ-\\d{4}", label: "PROJECT" };

  it("accepts a valid rule", () => {
    expect(ruleProblem(good)).toBeNull();
  });

  it.each([
    ["blank name", { ...good, name: "  " }, "Name is required."],
    ["bad label", { ...good, label: "lower" }, "Label must start with"],
    ["empty label", { ...good, label: "" }, "Label must start with"],
    ["empty pattern", { ...good, pattern: " " }, "Enter a pattern."],
    ["lookahead", { ...good, pattern: "(?=x)" }, "Lookahead and lookbehind"],
    ["backreference", { ...good, pattern: "(a)\\1" }, "Back-references"],
  ])("rejects %s", (_name, draft, message) => {
    expect(ruleProblem(draft)?.startsWith(message)).toBe(true);
  });

  it("asks for a word or phrase on keyword rules and does not check regex syntax", () => {
    expect(ruleProblem({ ...good, kind: "keyword", pattern: "" })).toBe("Enter a word or phrase.");
    expect(ruleProblem({ ...good, kind: "keyword", pattern: "(?=x)" })).toBeNull();
  });
});

describe("copyName", () => {
  it("adds ' (copy)' and then numbers the copies", () => {
    expect(copyName("Acme", 1)).toBe("Acme (copy)");
    expect(copyName("Acme", 2)).toBe("Acme (copy) 2");
    expect(copyName("Acme", 3)).toBe("Acme (copy) 3");
  });

  it("keeps the name within the maximum length", () => {
    const long = "x".repeat(NAME_MAX);
    expect(copyName(long, 1).length).toBeLessThanOrEqual(NAME_MAX);
    expect(copyName(long, 1).endsWith(" (copy)")).toBe(true);
    expect(copyName(long, 2).endsWith(" (copy) 2")).toBe(true);
  });
});

describe("isNameConflict", () => {
  it.each([
    [new ApiError(409, "conflict"), true],
    [new ApiError(400, "name already exists"), true],
    [new ApiError(400, "label is not valid"), false],
    [new ApiError(500, "name"), false],
    [new Error("name"), false],
  ])("classifies %o", (err, expected) => {
    expect(isNameConflict(err)).toBe(expected);
  });
});
