import { useCallback, useState } from "react";
import { LABEL_GROUPS, type LabelGroupId } from "@/lib/label-groups";

// Which group headings are folded on the Rules and Rule sets pages. Open by default; the choice is kept in
// localStorage (one key per page). Storage can be missing or refuse access (private mode), so every call is wrapped.

const IDS = new Set<string>(LABEL_GROUPS.map((g) => g.id));

export const RULES_FOLD_KEY = "hyshys.rules.folded-groups";
export const RULE_SETS_FOLD_KEY = "hyshys.rule-sets.folded-groups";

// The folded ids in a stored value; anything that is not a JSON list of known group ids is ignored.
export function parseFolded(raw: string | null): Set<LabelGroupId> {
  if (raw === null) return new Set();
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return new Set();
    return new Set(value.filter((v): v is LabelGroupId => typeof v === "string" && IDS.has(v)));
  } catch {
    return new Set();
  }
}

function load(key: string): Set<LabelGroupId> {
  try {
    return parseFolded(window.localStorage.getItem(key));
  } catch {
    return new Set();
  }
}

function save(key: string, folded: ReadonlySet<LabelGroupId>): void {
  try {
    window.localStorage.setItem(key, JSON.stringify([...folded]));
  } catch {
    // Not remembered; the groups still fold for this visit.
  }
}

export interface FoldedGroups {
  folded: ReadonlySet<LabelGroupId>;
  toggle: (id: LabelGroupId) => void;
}

export function useFoldedGroups(storageKey: string): FoldedGroups {
  const [folded, setFolded] = useState<ReadonlySet<LabelGroupId>>(() => load(storageKey));
  const toggle = useCallback(
    (id: LabelGroupId) => {
      setFolded((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        save(storageKey, next);
        return next;
      });
    },
    [storageKey],
  );
  return { folded, toggle };
}

// The groups to hide right now: none while a search or a filter is active, so its matches stay visible.
export function effectiveFolded(folded: ReadonlySet<LabelGroupId>, filtering: boolean): ReadonlySet<LabelGroupId> {
  return filtering ? new Set<LabelGroupId>() : folded;
}
