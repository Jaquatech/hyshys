import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DraftRules } from "@/components/tester/DraftRules";
import { RuleDialog } from "@/components/tester/RuleDialog";
import type { BuiltinRule } from "@/lib/api-tester";
import type { DraftRule } from "@/lib/tester";
import type { Rule } from "@/lib/types";
import { cn } from "@/lib/utils";

interface RulesPanelProps {
  // Saved rules in engine order.
  rules: Rule[];
  loading: boolean;
  loadError: string | null;
  selected: Set<number> | null;
  builtins: BuiltinRule[];
  builtinError: string | null;
  onToggle: (id: number) => void;
  onToggleAll: () => void;
  drafts: DraftRule[];
  onDraftsChange: (drafts: DraftRule[]) => void;
}

// Left column: master checkbox, one row per saved rule, and the collapsed draft rules.
export function RulesPanel({
  rules,
  loading,
  loadError,
  selected,
  builtins,
  builtinError,
  onToggle,
  onToggleAll,
  drafts,
  onDraftsChange,
}: RulesPanelProps) {
  const [openId, setOpenId] = useState<number | null>(null);
  const masterRef = useRef<HTMLInputElement>(null);

  const chosen = selected ?? new Set<number>();
  const count = rules.filter((r) => chosen.has(r.id)).length;
  const all = rules.length > 0 && count === rules.length;
  const some = count > 0 && !all;
  const openRule = rules.find((r) => r.id === openId) ?? null;

  useEffect(() => {
    if (masterRef.current) masterRef.current.indeterminate = some;
  }, [some]);

  return (
    <>
      <CardHeader className="gap-2 border-b border-border pb-3">
        <CardTitle>Rules</CardTitle>
        <label className="flex items-center gap-2 text-sm">
          <input
            ref={masterRef}
            type="checkbox"
            aria-label="Select all rules"
            className="size-4 accent-primary"
            checked={all}
            disabled={rules.length === 0 || selected === null}
            onChange={onToggleAll}
          />
          <span className="text-muted-foreground">{`${count} of ${rules.length} selected`}</span>
        </label>
      </CardHeader>

      <CardContent className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
        {loading && <p className="text-sm text-muted-foreground">Loading rules…</p>}
        {loadError !== null && <p className="text-sm text-destructive">{loadError}</p>}
        {!loading && loadError === null && rules.length === 0 && (
          <p className="text-sm text-muted-foreground">No saved rules yet.</p>
        )}

        <ul className="flex flex-col" aria-label="Saved rules">
          {rules.map((rule) => (
            <li
              key={rule.id}
              className={cn("flex items-center gap-2 py-1.5", !rule.enabled && "opacity-60")}
            >
              <input
                type="checkbox"
                aria-label={`Select ${rule.name}`}
                className="size-4 shrink-0 accent-primary"
                checked={chosen.has(rule.id)}
                disabled={selected === null}
                onChange={() => onToggle(rule.id)}
              />
              <button
                type="button"
                className="min-w-0 flex-1 truncate text-left text-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => setOpenId(rule.id)}
              >
                {rule.name}
              </button>
              <Badge variant="violet" className="shrink-0 px-2 py-0 text-[11px]">
                {rule.label}
              </Badge>
            </li>
          ))}
        </ul>

        <DraftRules drafts={drafts} onChange={onDraftsChange} />
      </CardContent>

      <RuleDialog
        rule={openRule}
        builtins={builtins}
        builtinError={builtinError}
        onClose={() => setOpenId(null)}
      />
    </>
  );
}
