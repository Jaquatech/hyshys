import { useCallback, useEffect, useState } from "react";
import { listRules } from "@/lib/api";
import { listBuiltinRules, readSelection, writeSelection, type BuiltinRule } from "@/lib/api-tester";
import { describeTestError } from "@/lib/tester";
import type { Rule } from "@/lib/types";

export type Loadable<T> = { status: "loading" } | { status: "ready"; items: T } | { status: "error"; message: string };

export interface TesterRules {
  rules: Loadable<Rule[]>;
  builtins: Loadable<BuiltinRule[]>;
  // Ids of the selected saved rules. null until the saved rules have loaded.
  selected: Set<number> | null;
  setSelected: (next: Set<number>) => void;
}

// Loads the saved rules and the built-in list, and keeps the selection. The default selection is every
// enabled rule; a selection stored earlier in this session wins.
export function useTesterRules(): TesterRules {
  const [rules, setRules] = useState<Loadable<Rule[]>>({ status: "loading" });
  const [builtins, setBuiltins] = useState<Loadable<BuiltinRule[]>>({ status: "loading" });
  const [selected, setSelectedState] = useState<Set<number> | null>(null);

  useEffect(() => {
    let active = true;
    listRules().then(
      (items) => {
        if (active) setRules({ status: "ready", items: Array.isArray(items) ? items : [] });
      },
      (err: unknown) => {
        if (active) setRules({ status: "error", message: describeTestError(err) });
      },
    );
    listBuiltinRules().then(
      (items) => {
        if (active) setBuiltins({ status: "ready", items: Array.isArray(items) ? items : [] });
      },
      (err: unknown) => {
        if (active) setBuiltins({ status: "error", message: describeTestError(err) });
      },
    );
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (rules.status !== "ready" || selected !== null) return;
    const items = rules.items;
    const stored = readSelection();
    if (stored === null) {
      setSelectedState(new Set(items.filter((r) => r.enabled).map((r) => r.id)));
      return;
    }
    const known = new Set(items.map((r) => r.id));
    setSelectedState(new Set(stored.filter((id) => known.has(id))));
  }, [rules, selected]);

  const setSelected = useCallback((next: Set<number>) => {
    setSelectedState(next);
    writeSelection([...next]);
  }, []);

  return { rules, builtins, selected, setSelected };
}
