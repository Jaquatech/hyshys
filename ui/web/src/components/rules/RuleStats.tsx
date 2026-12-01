import { Badge } from "@/components/ui/badge";
import { isPackRule, PACK_OFF_TEXT } from "@/components/rules/rule-inbox";
import type { RuleSet } from "@/lib/api-rule-sets";
import { totalHits } from "@/lib/rule-hits";
import type { Rule } from "@/lib/types";

// Names of the sets that use a rule. A disabled rule is in no set (it is not used until enabled); `default` always
// has every enabled rule. A pack rule differs: a set that lists it uses it whether or not it is on, `default` has it
// only when it is on, and a retired one is in no set.
export function setsUsing(rule: Rule, sets: readonly RuleSet[]): string[] {
  if (isPackRule(rule)) {
    if (rule.retired) return [];
    return sets
      .filter((s) => (s.all_rules ? rule.enabled : s.rule_ids.includes(rule.id)))
      .map((s) => s.name);
  }
  if (!rule.enabled) return [];
  return sets.filter((s) => s.all_rules || s.rule_ids.includes(rule.id)).map((s) => s.name);
}

interface RuleStatsProps {
  rule: Rule;
  // Hits of this rule over 24 h (12 buckets), or undefined when none were recorded or the call failed.
  series: readonly number[] | undefined;
  // Null while the sets are loading or could not be loaded: the chips are then left out.
  sets: readonly RuleSet[] | null;
}

// Under the editor: "Hushed in 24 h" and "Used by rule sets" (spec section 4).
export function RuleStats({ rule, series, sets }: RuleStatsProps) {
  const used = sets === null ? null : setsUsing(rule, sets);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="rounded-lg border border-border bg-background p-3.5">
        <p className="text-xs text-muted-foreground">Hushed in 24 h</p>
        <p className="mt-1 text-2xl font-semibold tabular-nums">{totalHits(series).toLocaleString("en")}</p>
      </div>
      {used !== null && (
        <div className="rounded-lg border border-border bg-background p-3.5">
          <p className="text-xs text-muted-foreground">Used by rule sets</p>
          <ul aria-label="Used by rule sets" className="mt-2 flex flex-wrap gap-1.5">
            {used.length === 0 ? (
              <li className="text-sm text-muted-foreground">
                {rule.retired
                  ? "None: the rule is retired"
                  : isPackRule(rule)
                    ? `No rule set. ${PACK_OFF_TEXT}`
                    : rule.enabled
                      ? "No rule set"
                      : "None: the rule is disabled"}
              </li>
            ) : (
              used.map((name) => (
                <li key={name}>
                  <Badge variant="violet">{name}</Badge>
                </li>
              ))
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
