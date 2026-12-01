import { useEffect, useMemo, useState } from "react";
import { listRules } from "@/lib/api";
import { listRuleSets, type RuleSet } from "@/lib/api-rule-sets";
import { DEFAULT_SET_VALUE, setLabel, setValue } from "@/lib/api-tester";
import type { Rule } from "@/lib/types";

export interface SetOption {
  value: string;
  label: string;
  // The id to send; null for the default entry without a database row.
  id: number | null;
}

export interface PlaygroundSets {
  // False until the rule sets (or their failure) are known, so the first run already has the right set.
  ready: boolean;
  options: SetOption[];
  // The rule list, for list names; null when it failed to load.
  rules: Rule[] | null;
  value: string;
  setValue: (value: string) => void;
  // The id of the chosen set, null when the default rules are meant.
  chosenId: number | null;
}

// Loads the rule sets for the picker. A failed load leaves a lone "default" entry: the Playground still runs.
export function usePlaygroundSets(): PlaygroundSets {
  const [sets, setSets] = useState<RuleSet[] | null>(null);
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [rulesDone, setRulesDone] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    listRuleSets().then(
      (items) => {
        if (active) setSets(Array.isArray(items) ? items : []);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    listRules().then(
      (items) => {
        if (!active) return;
        setRules(Array.isArray(items) ? items : null);
        setRulesDone(true);
      },
      () => {
        if (active) setRulesDone(true);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  const options = useMemo<SetOption[]>(() => {
    if (sets === null || sets.length === 0) return [{ value: DEFAULT_SET_VALUE, label: "default", id: null }];
    return sets.map((s) => ({ value: setValue(s), label: setLabel(s, rules), id: s.id }));
  }, [sets, rules]);

  const ready = (sets !== null || failed) && rulesDone;
  // Until the user picks one, the set named default (else the first entry).
  const fallback = sets?.find((s) => s.name === "default");
  const defaultValue = fallback ? setValue(fallback) : (options[0]?.value ?? DEFAULT_SET_VALUE);
  const value = chosen !== null && options.some((o) => o.value === chosen) ? chosen : defaultValue;
  const chosenId = options.find((o) => o.value === value)?.id ?? null;

  return { ready, options, rules, value, setValue: setChosen, chosenId };
}
