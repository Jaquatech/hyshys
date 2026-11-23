import type { KeyboardEvent, ReactNode } from "react";
import { RULE_FILTERS, type RuleFilter } from "@/components/rules/rule-inbox";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { Rule, RuleKind } from "@/lib/types";
import { cn } from "@/lib/utils";

const KIND_VARIANT = {
  builtin: "outline",
  regex: "violet",
  keyword: "default",
} as const satisfies Record<RuleKind, "outline" | "violet" | "default">;

const KIND_TEXT = { builtin: "built-in", regex: "regex", keyword: "keyword" } as const satisfies Record<RuleKind, string>;

interface RuleListPaneProps {
  // The rules to show: already sorted and filtered.
  rules: Rule[];
  selectedId: number | null;
  query: string;
  onQueryChange: (query: string) => void;
  filter: RuleFilter;
  onFilterChange: (filter: RuleFilter) => void;
  checked: ReadonlySet<number>;
  onCheck: (id: number, checked: boolean) => void;
  onSelectAll: (ids: number[]) => void;
  onClearChecked: () => void;
  onSelect: (id: number) => void;
  onMove: (delta: 1 | -1) => void;
  onToggle: (rule: Rule, enabled: boolean) => void;
  onBulkEnable: () => void;
  onBulkDisable: () => void;
  onBulkDelete: () => void;
  bulkNote: string | null;
  // Shown on the right of the search box.
  action: ReactNode;
}

// The left column of the inbox: search, filter chips, the rows, and the bulk bar when rows are checked.
export function RuleListPane({
  rules,
  selectedId,
  query,
  onQueryChange,
  filter,
  onFilterChange,
  checked,
  onCheck,
  onSelectAll,
  onClearChecked,
  onSelect,
  onMove,
  onToggle,
  onBulkEnable,
  onBulkDisable,
  onBulkDelete,
  bulkNote,
  action,
}: RuleListPaneProps) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      onMove(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      onMove(-1);
    }
  };

  return (
    <section aria-label="Rules" className="grid content-start gap-3">
      <div className="flex items-center gap-2">
        <Input
          type="search"
          aria-label="Search rules"
          placeholder="Search name, label or pattern"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
        />
        {action}
      </div>

      <div role="group" aria-label="Filter" className="flex flex-wrap gap-1.5">
        {RULE_FILTERS.map((chip) => (
          <button
            key={chip.id}
            type="button"
            aria-pressed={filter === chip.id}
            onClick={() => onFilterChange(chip.id)}
            className={cn(
              "rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              filter === chip.id
                ? "border-primary/40 bg-primary/15 text-primary"
                : "border-border text-muted-foreground hover:bg-accent",
            )}
          >
            {chip.label}
          </button>
        ))}
      </div>

      {checked.size > 0 && (
        <div role="toolbar" aria-label="Bulk actions" className="grid gap-2 rounded-md border border-border bg-card p-2.5 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-auto font-medium">{checked.size} selected</span>
            <Button size="sm" variant="outline" onClick={onBulkEnable}>
              Enable
            </Button>
            <Button size="sm" variant="outline" onClick={onBulkDisable}>
              Disable
            </Button>
            <Button size="sm" variant="ghost" className="text-destructive" onClick={onBulkDelete}>
              Delete
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="ghost" onClick={() => onSelectAll(rules.map((r) => r.id))}>
              Select all
            </Button>
            <Button size="sm" variant="ghost" onClick={onClearChecked}>
              Clear
            </Button>
          </div>
        </div>
      )}
      {bulkNote !== null && (
        <p role="status" className="text-sm text-muted-foreground">
          {bulkNote}
        </p>
      )}

      <p className="text-xs text-muted-foreground">Earlier rules win when matches overlap.</p>

      {rules.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
          No rules match this filter.
        </p>
      ) : (
        <div
          role="listbox"
          aria-label="Rule list"
          tabIndex={0}
          onKeyDown={onKeyDown}
          className="grid max-h-[70vh] content-start gap-0.5 overflow-y-auto rounded-lg border border-border bg-card p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {rules.map((rule) => {
            const selected = rule.id === selectedId;
            return (
              <div
                key={rule.id}
                role="option"
                aria-selected={selected}
                onClick={() => onSelect(rule.id)}
                className={cn(
                  "flex cursor-pointer items-center gap-3 rounded-md px-2.5 py-2 transition-colors hover:bg-accent",
                  selected && "bg-accent",
                  !rule.enabled && "opacity-60",
                )}
              >
                <span onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    aria-label={`Select ${rule.name}`}
                    checked={checked.has(rule.id)}
                    onChange={(e) => onCheck(rule.id, e.target.checked)}
                    className="size-4 accent-primary"
                  />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{rule.name}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <code className="font-mono text-xs text-muted-foreground">{rule.label}</code>
                    <Badge variant={KIND_VARIANT[rule.kind]}>{KIND_TEXT[rule.kind]}</Badge>
                  </div>
                </div>
                <span onClick={(e) => e.stopPropagation()}>
                  <Switch
                    aria-label={`Enabled: ${rule.name}`}
                    checked={rule.enabled}
                    onCheckedChange={(enabled) => onToggle(rule, enabled)}
                  />
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
