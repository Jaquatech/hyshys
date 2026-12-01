import { ChevronDown, ChevronRight } from "lucide-react";
import { countryOptions, type ListSelects } from "@/components/rules/rule-inbox";
import { LABEL_GROUPS, type LabelGroup, type LabelGroupId } from "@/lib/label-groups";
import type { Rule } from "@/lib/types";

const SELECT_CLASS =
  "h-8 min-w-0 flex-1 rounded-[9px] border border-line bg-ink/40 px-2 text-sm text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-hush";

interface ViewSelectsProps {
  rules: readonly Rule[];
  value: ListSelects;
  onChange: (next: ListSelects) => void;
}

// The Country and Group selects of the Rules and Rule sets pages. Countries are the ones present in `rules`
// ("EU" for the EU-wide pack rules).
export function ViewSelects({ rules, value, onChange }: ViewSelectsProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="flex min-w-[9rem] flex-1 items-center gap-2 text-xs text-muted-foreground">
        Country
        <select
          aria-label="Country"
          className={SELECT_CLASS}
          value={value.country}
          onChange={(e) => onChange({ ...value, country: e.target.value })}
        >
          <option value="">All</option>
          {countryOptions(rules).map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </select>
      </label>
      <label className="flex min-w-[9rem] flex-1 items-center gap-2 text-xs text-muted-foreground">
        Group
        <select
          aria-label="Group"
          className={SELECT_CLASS}
          value={value.group}
          onChange={(e) => onChange({ ...value, group: e.target.value as LabelGroupId | "" })}
        >
          <option value="">All</option>
          {LABEL_GROUPS.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

interface GroupToggleProps {
  group: LabelGroup;
  folded: boolean;
  count: number;
  onToggle: () => void;
  // Shown on the right, e.g. "3 hits in 24 h".
  extra?: string;
}

// The heading of a group: a button that folds and unfolds the rows below it.
export function GroupToggle({ group, folded, count, onToggle, extra }: GroupToggleProps) {
  const Chevron = folded ? ChevronRight : ChevronDown;
  return (
    <button
      type="button"
      aria-expanded={!folded}
      aria-label={`${group.name}, ${count} ${count === 1 ? "rule" : "rules"}`}
      onClick={onToggle}
      className="flex w-full min-w-0 items-center gap-2 rounded-md px-2.5 pb-1 pt-2.5 text-left text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Chevron aria-hidden className="size-3.5 shrink-0" />
      <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: group.color }} />
      <span className="min-w-0 truncate font-semibold uppercase tracking-wide">{group.name}</span>
      <span className="shrink-0 tabular-nums">{count}</span>
      {extra !== undefined && <span className="ml-auto shrink-0 whitespace-nowrap tabular-nums">{extra}</span>}
    </button>
  );
}
