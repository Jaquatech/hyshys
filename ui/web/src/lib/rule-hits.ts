import { groupOfRule, LABEL_GROUPS, type LabelGroup } from "@/lib/label-groups";
import type { RuleHits } from "@/lib/api-rules";
import type { Rule } from "@/lib/types";

// Pure helpers for the Rules page: the sparkline, totals and the grouping by kind (same map as the Overview).

// The key of a rule in the hits map: the proxy writes the engine name for a built-in (the rule's pattern) and the
// display name for a custom rule.
export function hitKey(rule: Pick<Rule, "kind" | "pattern" | "name">): string {
  return rule.kind === "builtin" ? rule.pattern : rule.name;
}

export function totalHits(series: readonly number[] | undefined): number {
  return series === undefined ? 0 : series.reduce((sum, n) => sum + n, 0);
}

// Points for an SVG polyline, left to right, the highest value at the top. A flat zero series is a line on the
// bottom edge. One value or none is drawn as a short flat line.
export function sparklinePoints(series: readonly number[], width: number, height: number): string {
  const values = series.length === 0 ? [0, 0] : series.length === 1 ? [series[0], series[0]] : series;
  const max = Math.max(...values, 1);
  const pad = 1;
  return values
    .map((value, i) => {
      const x = (i / (values.length - 1)) * width;
      const y = pad + (1 - value / max) * (height - 2 * pad);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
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
