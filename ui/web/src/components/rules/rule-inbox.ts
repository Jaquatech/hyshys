import { DEFAULT_SET } from "@/components/rule-sets/rule-set-model";
import type { RuleSet } from "@/lib/api-rule-sets";
import type { BuiltinRule } from "@/lib/api-rules";
import { groupOfRule, type LabelGroupId } from "@/lib/label-groups";
import { NAME_MAX, unsupportedSyntax } from "@/lib/rulebuilder";
import type { Rule, RuleKind } from "@/lib/types";

// Pure helpers for the rules inbox: order, filter, validation and built-in descriptions. No fetch, no React.

// Engine order: keyword rules, then regex rules (each by creation), then built-in detectors.
const RANK: Record<RuleKind, number> = { keyword: 0, regex: 1, builtin: 2 };

export function sortRules(rules: Rule[]): Rule[] {
  return [...rules].sort((a, b) => RANK[a.kind] - RANK[b.kind] || a.id - b.id);
}

export type RuleFilter = "all" | "custom" | "builtin" | "packs" | "disabled";

export const RULE_FILTERS: { id: RuleFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "custom", label: "Custom" },
  { id: "builtin", label: "Built-in" },
  { id: "packs", label: "Packs" },
  { id: "disabled", label: "Disabled" },
];

// The name the lists show: the pack spec's list name when it has one, else the rule's own name.
export function ruleName(rule: Pick<Rule, "name" | "display_name">): string {
  return rule.display_name || rule.name;
}

// The country a rule belongs to, for the Country select: a pack rule's country ("EU" for EU-wide ones); the built-in
// hetu and ytunnus rules are Finnish. Null for everything else.
export function ruleCountry(rule: Pick<Rule, "kind" | "pattern" | "pack" | "country">): string | null {
  if (isPackRule(rule)) return rule.country || null;
  if (rule.kind === "builtin" && (rule.pattern === "hetu" || rule.pattern === "ytunnus")) return "FI";
  return null;
}

// The countries present in the rules, sorted by code.
export function countryOptions(rules: readonly Rule[]): string[] {
  const codes = new Set<string>();
  for (const rule of rules) {
    const code = ruleCountry(rule);
    if (code !== null) codes.add(code);
  }
  return [...codes].sort();
}

// The Country and Group selects: "" means all.
export interface ListSelects {
  country: string;
  group: LabelGroupId | "";
}

export const NO_SELECTS: ListSelects = { country: "", group: "" };

// True when a rule matches the Country and Group selects and the search text (any case): display name, title, spec id
// (the `name` of a pack rule), label, pattern or country code.
export function matchesView(rule: Rule, query: string, selects: ListSelects = NO_SELECTS): boolean {
  if (selects.country !== "" && ruleCountry(rule) !== selects.country) return false;
  if (selects.group !== "" && groupOfRule(rule) !== selects.group) return false;
  const needle = query.trim().toLowerCase();
  if (needle === "") return true;
  return [ruleName(rule), rule.name, rule.title, rule.label, rule.pattern, ruleCountry(rule)].some(
    (text) => typeof text === "string" && text.toLowerCase().includes(needle),
  );
}

// Keeps the rules that pass the chip, the selects and the search text. The input order is kept, so pass rules already
// sorted. "Built-in" is the built-in detectors without the pack rules; "Packs" is the pack rules.
export function filterRules(rules: Rule[], filter: RuleFilter, query: string, selects: ListSelects = NO_SELECTS): Rule[] {
  return rules.filter((rule) => {
    if (filter === "custom" && rule.kind === "builtin") return false;
    if (filter === "builtin" && (rule.kind !== "builtin" || isPackRule(rule))) return false;
    if (filter === "packs" && !isPackRule(rule)) return false;
    if (filter === "disabled" && rule.enabled) return false;
    return matchesView(rule, query, selects);
  });
}

// What the list row says instead of a switch. The words carry the meaning; the colour only backs them up.
export interface RuleStatus {
  text: "On" | "In sets" | "Off" | "Retired";
  className: string;
}

// "Retired", "On", "In sets" (a pack rule that is off but belongs to a rule set other than default, so it works
// there) or "Off". `sets` is null while the rule sets are not loaded: then a pack rule that is off is just "Off".
export function ruleStatus(rule: Rule, sets: readonly Pick<RuleSet, "name" | "rule_ids">[] | null): RuleStatus {
  if (rule.retired === true) return { text: "Retired", className: "text-muted-foreground" };
  if (rule.enabled) return { text: "On", className: "text-safe" };
  if (isPackRule(rule) && sets !== null && sets.some((s) => s.name !== DEFAULT_SET && s.rule_ids.includes(rule.id))) {
    return { text: "In sets", className: "text-warning" };
  }
  return { text: "Off", className: "text-muted-foreground" };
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

// Shown in the detail pane of a pack rule whose list name is also the name of a built-in rule (fi.hetu and HETU).
export const SAME_AS_BUILTIN_TEXT = "Same as the built-in rule; a rule set that has the built-in skips this one.";

// True when a pack rule's list name equals the name of one of the built-in rules (non-pack builtin rows).
export function sameAsBuiltin(rule: Rule, rules: readonly Rule[]): boolean {
  if (!isPackRule(rule) || !rule.display_name) return false;
  return rules.some((r) => r.kind === "builtin" && !isPackRule(r) && r.name === rule.display_name);
}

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
