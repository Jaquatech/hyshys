import type { ReactNode } from "react";
import { clientsLabel, rulesLabel, setKey } from "@/components/rule-sets/rule-set-model";
import type { RuleSet } from "@/lib/api-rule-sets";
import { cn } from "@/lib/utils";

interface RuleSetListProps {
  // Already sorted: default first, then by name.
  sets: RuleSet[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
  // Shown on the right of the heading, for the "New set" button.
  action: ReactNode;
}

// The left column: every set with its rule and client counts. The selected set is marked with aria-current.
export function RuleSetList({ sets, selectedKey, onSelect, action }: RuleSetListProps) {
  return (
    <section aria-label="Rule sets" className="grid content-start gap-3 xl:min-h-0 xl:overflow-y-auto">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold">Sets</p>
        {action}
      </div>

      <ul aria-label="Rule set list" className="grid gap-1">
        {sets.map((set) => {
          const key = setKey(set);
          const selected = key === selectedKey;
          return (
            <li key={key}>
              <button
                type="button"
                aria-current={selected ? "true" : undefined}
                onClick={() => onSelect(key)}
                className={cn(
                  "grid w-full gap-0.5 rounded-md border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  selected ? "border-primary/40 bg-primary/15" : "border-transparent hover:bg-accent",
                )}
              >
                <span className="truncate text-sm font-medium">{set.name}</span>
                <span className="text-xs text-muted-foreground">
                  {rulesLabel(set)} · {clientsLabel(set.clients.length)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {sets.length <= 1 && (
        <p className="text-xs text-muted-foreground">
          No other rule sets yet. Clients without an assignment use default.
        </p>
      )}
    </section>
  );
}
