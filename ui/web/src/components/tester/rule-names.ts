import { ruleName } from "@/components/rules/rule-inbox";
import type { Rule } from "@/lib/types";

export interface ShownName {
  // What the tables show.
  text: string;
  // The tooltip: the engine name too when it differs.
  title: string;
}

export type NameResolver = (engineName: string) => ShownName;

// Maps the names the engine sends to the list names of the Rules page: a built-in rule by its detector name (the
// row's pattern), a pack rule by its spec id (the row's name, also its pattern). A custom rule's own name wins over
// either, and so does a name a draft rule of the current run uses. Unknown names, or no rule list, stay as sent.
export function buildNameResolver(rules: readonly Rule[] | null, draftNames: readonly string[] = []): NameResolver {
  const listed = new Map<string, string>();
  const keep = new Set<string>(draftNames);
  for (const rule of rules ?? []) {
    if (rule.kind === "builtin") {
      if (!listed.has(rule.pattern)) listed.set(rule.pattern, ruleName(rule));
    } else {
      keep.add(rule.name);
    }
  }
  return (engineName) => {
    const shown = keep.has(engineName) ? undefined : listed.get(engineName);
    if (shown === undefined || shown === engineName) return { text: engineName, title: engineName };
    return { text: shown, title: `${shown} (${engineName})` };
  };
}
