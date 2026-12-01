import type { BuiltinRule } from "@/lib/api-rules";
import { NAME_MAX, unsupportedSyntax } from "@/lib/rulebuilder";
import type { Rule, RuleKind } from "@/lib/types";

// Pure helpers for the rules inbox: order, filter, validation and built-in descriptions. No fetch, no React.

// Engine order: keyword rules, then regex rules (each by creation), then built-in detectors.
const RANK: Record<RuleKind, number> = { keyword: 0, regex: 1, builtin: 2 };

export function sortRules(rules: Rule[]): Rule[] {
  return [...rules].sort((a, b) => RANK[a.kind] - RANK[b.kind] || a.id - b.id);
}

export type RuleFilter = "all" | "custom" | "builtin" | "disabled";

export const RULE_FILTERS: { id: RuleFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "custom", label: "Custom" },
  { id: "builtin", label: "Built-in" },
  { id: "disabled", label: "Disabled" },
];

// Keeps the rules that pass the chip and whose name, label or pattern contains the search text (any case).
// The input order is kept, so pass rules already sorted.
export function filterRules(rules: Rule[], filter: RuleFilter, query: string): Rule[] {
  const needle = query.trim().toLowerCase();
  return rules.filter((rule) => {
    if (filter === "custom" && rule.kind === "builtin") return false;
    if (filter === "builtin" && rule.kind !== "builtin") return false;
    if (filter === "disabled" && rule.enabled) return false;
    if (needle === "") return true;
    return [rule.name, rule.label, rule.pattern].some((text) => text.toLowerCase().includes(needle));
  });
}

// Reads the rule id from the URL (?rule=12). Null when it is missing or not a number.
export function parseRuleId(value: string | null): number | null {
  return value !== null && /^\d+$/.test(value) ? Number(value) : null;
}

const LABEL_RE = /^[A-Z][A-Z0-9_]{0,23}$/;
export const LABEL_PROBLEM = "Label must start with A-Z and use only A-Z, 0-9 and _ (up to 24 characters).";
const KEYWORD_MAX_BYTES = 200;
const KEYWORD_LIST_MAX_CHARS = 20000;

export interface EditableRule {
  name: string;
  kind: "regex" | "keyword";
  pattern: string;
  label: string;
}

// The first problem with a custom rule as it would be saved, or null when it can be saved.
// Same checks as the guided builder: name, label format, non-empty pattern, and no regex syntax RE2 rejects.
export function ruleProblem(draft: EditableRule): string | null {
  const name = draft.name.trim();
  if (name === "") return "Name is required.";
  if (name.length > NAME_MAX) return `Name must be at most ${NAME_MAX} characters.`;
  if (!LABEL_RE.test(draft.label)) return LABEL_PROBLEM;
  const pattern = draft.pattern.trim();
  if (pattern === "") return draft.kind === "keyword" ? "Enter a word or phrase." : "Enter a pattern.";
  if (draft.kind === "regex") return unsupportedSyntax(pattern);
  if (pattern.length > KEYWORD_LIST_MAX_CHARS) return `The list must be at most ${KEYWORD_LIST_MAX_CHARS} characters.`;
  // One phrase per line.
  if (pattern.split("\n").some((line) => new TextEncoder().encode(line.trim()).length > KEYWORD_MAX_BYTES)) {
    return `A word or phrase must be at most ${KEYWORD_MAX_BYTES} bytes.`;
  }
  return null;
}

// A pack rule: a row installed from a rule pack (kind builtin, name and pattern are the spec id).
export function isPackRule(rule: Pick<Rule, "pack">): boolean {
  return rule.pack !== undefined && rule.pack !== null;
}

// What "off" means for a pack rule: it is not in the default set, but every rule set that includes it uses it.
export const PACK_OFF_TEXT = "Off in the default set; used in the rule sets that include it.";

// The built-in detector with the same name as the rule. Built-in rows keep that name in `pattern`.
export function findBuiltin(rule: Rule, builtins: BuiltinRule[]): BuiltinRule | null {
  return builtins.find((b) => b.name === rule.pattern) ?? null;
}

// Plain-language text for each built-in detector, keyed by its name.
const BUILTIN_TEXT: Record<string, string> = {
  email: "Email addresses, such as jane@example.com.",
  ipv4: "IPv4 addresses, such as 10.0.0.12.",
  private_key: "Private key blocks in PEM format, from the BEGIN line to the END line.",
  jwt: "JSON Web Tokens: three base64url parts separated by dots.",
  api_key: "API keys and access tokens in common, recognisable formats.",
  aws_key: "AWS access key IDs, such as AKIA followed by 16 characters.",
  secret_assign: "Secrets assigned to a name, such as password = value or api_key: value.",
  iban: "IBAN bank account numbers.",
  card: "Payment card numbers.",
  hetu: "Finnish personal identity codes (henkilötunnus).",
  ytunnus: "Finnish business IDs (Y-tunnus).",
  phone: "Phone numbers.",
  name: "Person names: a common Finnish or English first name followed by a surname, or a title such as Dr or Herra and a surname. Off until you turn it on.",
  org: "Organization names: capitalised words ending in a legal form such as Oy, Ab, Ltd or Inc. Off until you turn it on.",
};

export function builtinDescription(name: string): string {
  return BUILTIN_TEXT[name] ?? "Built-in detector.";
}
