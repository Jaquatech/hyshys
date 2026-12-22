import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { Power, PowerOff, Trash2, X } from "lucide-react";
import { useCanWrite } from "@/components/auth/auth-context";
import {
  isPackRule,
  RULE_FILTERS,
  ruleName,
  ruleStatus,
  twinPack,
  type ListSelects,
  type RuleFilter,
  type Twins,
} from "@/components/rules/rule-inbox";
import { GroupToggle, ViewSelects } from "@/components/rules/ViewSelects";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Token } from "@/components/ui/token";
import type { RuleSet } from "@/lib/api-rule-sets";
import type { RuleHits } from "@/lib/api-rules";
import { groupOfRule, type LabelGroupId } from "@/lib/label-groups";
import { groupRules, placeholderExample } from "@/lib/rule-hits";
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
  // Every rule, for the countries of the Country select.
  allRules: Rule[];
  // The rule sets, for the "In sets" status. Null while they are not loaded.
  ruleSets: RuleSet[] | null;
  // Built-in rule id to its pack twin: the badge shows the twin's pack id.
  twins: Twins;
  selectedId: number | null;
  query: string;
  onQueryChange: (query: string) => void;
  filter: RuleFilter;
  onFilterChange: (filter: RuleFilter) => void;
  selects: ListSelects;
  onSelectsChange: (selects: ListSelects) => void;
  // Groups whose rows are hidden right now (empty while a search or a filter is active).
  folded: ReadonlySet<LabelGroupId>;
  // Folds or unfolds a group; works on the stored choice, which a search or filter does not change.
  onToggleGroup: (id: LabelGroupId) => void;
  checked: ReadonlySet<number>;
  onCheck: (id: number, checked: boolean) => void;
  onSelectAll: (ids: number[]) => void;
  onClearChecked: () => void;
  onSelect: (id: number) => void;
  onMove: (delta: 1 | -1) => void;
  onBulkEnable: () => void;
  onBulkDisable: () => void;
  onBulkDelete: () => void;
  // False when no checked rule is a custom rule: built-ins cannot be deleted.
  canDelete: boolean;
  bulkNote: string | null;
  // Hits per rule name over 24 h, for the group headings. Empty while loading or when the call failed.
  hits: RuleHits;
  // Shown on the right of the search box.
  action: ReactNode;
}

// The left column of the inbox: search, filter chips, the toolbar (always shown), the rows.
export function RuleListPane({
  rules,
  allRules,
  ruleSets,
  twins,
  selectedId,
  query,
  onQueryChange,
  filter,
  onFilterChange,
  selects,
  onSelectsChange,
  folded,
  onToggleGroup,
  checked,
  onCheck,
  onSelectAll,
  onClearChecked,
  onSelect,
  onMove,
  onBulkEnable,
  onBulkDisable,
  onBulkDelete,
  canDelete,
  bulkNote,
  hits,
  action,
}: RuleListPaneProps) {
  const canWrite = useCanWrite();
  const selectAllRef = useRef<HTMLInputElement>(null);
  // The rows on screen: rules in a folded group are not, so "select all" does not touch what cannot be seen.
  const shown = rules.filter((r) => !folded.has(groupOfRule(r)));
  const checkedVisible = shown.filter((r) => checked.has(r.id)).length;
  const allVisibleChecked = shown.length > 0 && checkedVisible === shown.length;
  const indeterminate = checkedVisible > 0 && !allVisibleChecked;
  const noneChecked = checked.size === 0;

  // The checkbox cannot show "partly selected" as an attribute, so it is set on the element.
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = indeterminate;
  }, [indeterminate]);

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
    <section aria-label="Rules" className="grid min-w-0 content-start gap-3">
      <div className="flex items-center gap-2">
        <Input
          type="search"
          aria-label="Search rules"
          placeholder="Search name, title, ID, label or pattern"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
        />
        {action}
      </div>

      <ViewSelects rules={allRules} value={selects} onChange={onSelectsChange} />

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

      {/* Fixed height and always rendered, so the list below does not move when the selection changes. */}
      {canWrite && (
      <div
        role="toolbar"
        aria-label="Bulk actions"
        className="flex h-11 items-center gap-2 rounded-md border border-border bg-card px-2.5 text-sm"
      >
        <input
          ref={selectAllRef}
          type="checkbox"
          aria-label="Select all visible rules"
          checked={allVisibleChecked}
          disabled={shown.length === 0}
          onChange={() => (allVisibleChecked ? onClearChecked() : onSelectAll(shown.map((r) => r.id)))}
          className="size-4 accent-primary"
        />
        <span className="mr-auto min-w-0 truncate font-medium">
          {noneChecked ? "None selected" : `${checked.size} selected`}
        </span>
        {/* Icon buttons with aria-label and title: four text buttons do not fit the 380 px column. */}
        <Button size="icon" variant="outline" aria-label="Enable" title="Enable" disabled={noneChecked} onClick={onBulkEnable}>
          <Power />
        </Button>
        <Button size="icon" variant="outline" aria-label="Disable" title="Disable" disabled={noneChecked} onClick={onBulkDisable}>
          <PowerOff />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          aria-label="Delete"
          title="Delete"
          className="text-destructive"
          disabled={noneChecked || !canDelete}
          onClick={onBulkDelete}
        >
          <Trash2 />
        </Button>
        <Button size="icon" variant="ghost" aria-label="Clear" title="Clear" disabled={noneChecked} onClick={onClearChecked}>
          <X />
        </Button>
      </div>
      )}
      <div className="min-h-5">
        {bulkNote !== null && (
          <p role="status" className="text-sm text-muted-foreground">
            {bulkNote}
          </p>
        )}
      </div>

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
          className="grid max-h-[70vh] min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-0.5 overflow-x-hidden overflow-y-auto rounded-lg border border-border bg-card p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {groupRules(rules, hits).map(({ group, rules: members, hits: groupHits }) => (
            <div key={group.id} role="group" aria-label={group.name} className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-0.5">
              <GroupToggle
                group={group}
                folded={folded.has(group.id)}
                count={members.length}
                onToggle={() => onToggleGroup(group.id)}
                extra={`${groupHits.toLocaleString("en")} ${groupHits === 1 ? "hit" : "hits"} in 24 h`}
              />
              {!folded.has(group.id) && members.map((rule) => {
                const selected = rule.id === selectedId;
                const status = ruleStatus(rule, ruleSets);
                return (
                  <div
                    key={rule.id}
                    role="option"
                    aria-selected={selected}
                    onClick={() => onSelect(rule.id)}
                    className={cn(
                      "flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-2 transition-colors hover:bg-accent",
                      selected && "bg-accent",
                      (!rule.enabled || rule.retired === true) && "opacity-60",
                    )}
                  >
                    {canWrite && (
                      <span className="shrink-0" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={`Select ${ruleName(rule)}`}
                          checked={checked.has(rule.id)}
                          onChange={(e) => onCheck(rule.id, e.target.checked)}
                          className="size-4 accent-primary"
                        />
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate whitespace-nowrap text-sm font-medium" title={ruleName(rule)}>
                        {ruleName(rule)}
                      </p>
                      <div className="mt-1 flex min-w-0 flex-nowrap items-center gap-1.5">
                        <span className="min-w-0 truncate">
                          <Token>{placeholderExample(rule.label)}</Token>
                        </span>
                        <Badge className="shrink-0" variant={KIND_VARIANT[rule.kind]}>
                          {isPackRule(rule) ? rule.pack : (twinPack(rule, twins) ?? KIND_TEXT[rule.kind])}
                        </Badge>
                        <Badge className="shrink-0" variant="outline">
                          {rule.stage === "post" ? "Post" : "Pre"}
                        </Badge>
                      </div>
                    </div>
                    {/* Text, not a switch: the list only shows the state; the detail pane and the bulk bar change it. */}
                    <span
                      title={
                        status.text === "In sets"
                          ? "Active in specific rule sets that include it (off in default)"
                          : status.text === "On"
                            ? "Enabled globally (active in default)"
                            : status.text === "Retired"
                              ? "No longer in any pack"
                              : "Disabled"
                      }
                      className={cn("w-14 shrink-0 text-right text-xs font-medium", status.className)}
                    >
                      {status.text}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
