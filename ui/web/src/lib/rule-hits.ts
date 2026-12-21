import { groupOfRule, LABEL_GROUPS, type LabelGroup } from "@/lib/label-groups";
import type { RuleHits } from "@/lib/api-rules";
import type { Rule } from "@/lib/types";

// Pure helpers for the Rules page: totals and the grouping by kind (same map as the Overview).

// The key of a rule in the hits map: the proxy writes the engine name for a built-in (the rule's pattern) and the
// display name for a custom rule.
export function hitKey(rule: Pick<Rule, "kind" | "pattern" | "name">): string {
  return rule.kind === "builtin" ? rule.pattern : rule.name;
}

export function totalHits(series: readonly number[] | undefined): number {
  return series === undefined ? 0 : series.reduce((sum, n) => sum + n, 0);
}

export interface RuleGroup {
  group: LabelGroup;
  rules: Rule[];
  // Hits of all rules of the group in the window.
  hits: number;
}

// Groups rules by the group of their label, in the order of LABEL_GROUPS. Groups without a rule are left out.
// Inside a group the rules are sorted by list name (case-insensitive, locale-aware), equal names by id. This is the
// display order only; matching priority in the proxy is unchanged.
export function groupRules(rules: readonly Rule[], hits: RuleHits): RuleGroup[] {
  return LABEL_GROUPS.map((group) => {
    const members = rules
      .filter((rule) => groupOfRule(rule) === group.id)
      .sort(
        (a, b) =>
          (a.display_name || a.name).localeCompare(b.display_name || b.name, undefined, { sensitivity: "base" }) ||
          a.id - b.id,
      );
    return { group, rules: members, hits: members.reduce((sum, rule) => sum + totalHits(hits[hitKey(rule)]), 0) };
  }).filter((g) => g.rules.length > 0);
}

// The rules in the order the grouped list shows them.
export function displayOrder(rules: readonly Rule[]): Rule[] {
  return groupRules(rules, {}).flatMap((g) => g.rules);
}

// The placeholder a rule produces, in the default format (HYSHYS_PLACEHOLDER_FORMAT can change it on the proxy).
export function placeholderExample(label: string): string {
  return `<${label}_1>`;
}
