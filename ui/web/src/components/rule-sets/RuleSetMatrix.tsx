import { Fragment, useEffect, useState, type KeyboardEvent } from "react";
import { Lock, MoreHorizontal, Plus, X } from "lucide-react";
import {
  isDefault,
  isNewKey,
  nameError,
  suggestions,
  type Column,
} from "@/components/rule-sets/rule-set-model";
import {
  isPackRule,
  findTwins,
  hiddenTwinIds,
  matchesView,
  NO_SELECTS,
  ruleName,
  sortRules,
  twinPack,
  type ListSelects,
} from "@/components/rules/rule-inbox";
import { GroupToggle, ViewSelects } from "@/components/rules/ViewSelects";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { KnownClient, RuleSet } from "@/lib/api-rule-sets";
import { groupRules } from "@/lib/rule-hits";
import type { Rule } from "@/lib/types";
import { effectiveFolded, RULE_SETS_FOLD_KEY, useFoldedGroups } from "@/lib/use-folded-groups";

export const DEFAULT_LOCK_TIP = "default always has every rule";

const KIND_TEXT = { builtin: "built-in", regex: "regex", keyword: "keyword" } as const;

interface RuleSetMatrixProps {
  columns: Column[];
  rules: Rule[];
  known: KnownClient[];
  // Text typed into each column's add-client field, and the message for the one that was refused.
  inputs: Record<string, string>;
  clientNote: { key: string; text: string } | null;
  canWrite: boolean;
  onToggle: (key: string, ruleId: number) => void;
  onRename: (key: string, name: string) => void;
  onInput: (key: string, text: string) => void;
  onAddClient: (key: string) => void;
  onRemoveClient: (key: string, client: string) => void;
  onRemoveNew: (key: string) => void;
  onRequestDelete: (set: RuleSet) => void;
  onRequestMode?: (set: RuleSet, mode: "enforce" | "shadow") => void;
  onAddSet: () => void;
}

// The rules-by-sets matrix (spec section 4): rules are rows, sets are columns, client chips sit in the column header.
// It holds no data of its own; every edit goes up to the page, which keeps the one draft.
export function RuleSetMatrix({
  columns,
  rules,
  known,
  inputs,
  clientNote,
  canWrite,
  onToggle,
  onRename,
  onInput,
  onAddClient,
  onRemoveClient,
  onRemoveNew,
  onRequestDelete,
  onRequestMode,
  onAddSet,
}: RuleSetMatrixProps) {
  const [menu, setMenu] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [selects, setSelects] = useState<ListSelects>(NO_SELECTS);
  const { folded: storedFolded, toggle: toggleGroup } = useFoldedGroups(RULE_SETS_FOLD_KEY);
  const options = suggestions(known, []);
  // Only the rows shown are filtered. The drafts hold every set's rule ids, so a hidden rule keeps its ticks and a
  // save sends them unchanged.
  // A pack twin of a built-in rule is hidden unless it is on or a set other than default holds it, saved or in the
  // draft (so a row does not vanish when it is unticked before saving).
  const twins = findTwins(rules);
  const hiddenTwins = hiddenTwinIds(
    twins,
    columns
      .filter((c) => !(c.base !== null && isDefault(c.base)))
      .flatMap((c) => [c.draft.ruleIds, ...(c.base !== null ? [c.base.rule_ids] : [])]),
  );
  const ctx = { twins, sets: null };
  const shownRules = sortRules(rules).filter((rule) => !hiddenTwins.has(rule.id) && matchesView(rule, query, selects, ctx));
  const groups = groupRules(shownRules, {});
  const filtering = query.trim() !== "" || selects.country !== "" || selects.group !== "";
  const folded = effectiveFolded(storedFolded, filtering);

  useEffect(() => {
    if (menu === null) return;
    const close = () => setMenu(null);
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("click", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  const onClientKey = (key: string) => (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      onAddClient(key);
    }
  };

  return (
    <div className="glass-panel min-w-0 overflow-x-auto rounded-lg border border-border bg-card">
      <datalist id="known-clients">
        {options.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <div className="grid gap-2 border-b border-border p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
        <input
          type="search"
          aria-label="Search rules"
          placeholder="Search name, title, ID, label or pattern"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="h-8 min-w-0 rounded-[9px] border border-line bg-ink/40 px-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-hush"
        />
        <ViewSelects rules={rules} value={selects} onChange={setSelects} />
      </div>
      {rules.some(isPackRule) && (
        <p className="border-b border-border px-3 py-2 text-xs text-muted-foreground">
          Pack rules that are off are used only in the rule sets that include them.
        </p>
      )}
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">Which rules protect the clients of each rule set</caption>
        <thead>
          <tr className="align-top">
            <th scope="col" className="sticky left-0 z-10 min-w-[14rem] bg-card p-3 text-left text-xs font-medium text-muted-foreground">
              Rule
            </th>
            {columns.map((column) => {
              const name = column.draft.name;
              const locked = column.base !== null && isDefault(column.base);
              const fresh = isNewKey(column.key);
              const problem = fresh && name !== "" ? nameError(name) : null;
              return (
                <th key={column.key} scope="col" className="min-w-[11rem] border-l border-border p-3 text-left font-normal">
                  <div className="grid gap-2">
                    <div className="flex items-center gap-1">
                      {fresh || renaming === column.key ? (
                        <input
                          autoFocus={fresh || renaming === column.key}
                          aria-label={fresh ? "Name of the new rule set" : `Name of ${column.base?.name ?? ""}`}
                          aria-invalid={problem !== null}
                          placeholder="Name"
                          value={name}
                          onChange={(e) => onRename(column.key, e.target.value)}
                          onBlur={() => setRenaming(null)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === "Escape") setRenaming(null);
                          }}
                          className="min-w-0 flex-1 rounded-md border border-input bg-background px-2 py-1 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        />
                      ) : (
                        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{name}</span>
                      )}
                      {fresh && (
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label="Remove the new rule set"
                          title="Remove the new rule set"
                          onClick={() => onRemoveNew(column.key)}
                        >
                          <X />
                        </Button>
                      )}
                      {locked && <Lock aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />}
                      {canWrite && !locked && column.base !== null && column.base.id !== null && (
                        <div className="relative">
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={`Options for ${column.base.name}`}
                            aria-haspopup="menu"
                            aria-expanded={menu === column.key}
                            onClick={(e) => {
                              e.stopPropagation();
                              setMenu(menu === column.key ? null : column.key);
                            }}
                          >
                            <MoreHorizontal />
                          </Button>
                          {menu === column.key && (
                            <div
                              role="menu"
                              aria-label={`${column.base.name} menu`}
                              className="absolute right-0 top-full z-20 mt-1 grid min-w-[9rem] gap-0.5 rounded-md border border-border bg-popover p-1 shadow-lg"
                            >
                              <button
                                type="button"
                                role="menuitem"
                                className="rounded px-2 py-1.5 text-left text-sm hover:bg-accent"
                                onClick={() => {
                                  setMenu(null);
                                  setRenaming(column.key);
                                }}
                              >
                                Rename
                              </button>
                              {onRequestMode && (
                                <button
                                  type="button"
                                  role="menuitem"
                                  className="rounded px-2 py-1.5 text-left text-sm hover:bg-accent"
                                  onClick={() => {
                                    setMenu(null);
                                    if (column.base !== null) {
                                      onRequestMode(column.base, column.base.mode === "shadow" ? "enforce" : "shadow");
                                    }
                                  }}
                                >
                                  {column.base.mode === "shadow" ? "Switch to enforce…" : "Switch to shadow"}
                                </button>
                              )}
                              <button
                                type="button"
                                role="menuitem"
                                className="rounded px-2 py-1.5 text-left text-sm text-destructive hover:bg-destructive/10"
                                onClick={() => {
                                  setMenu(null);
                                  if (column.base !== null) onRequestDelete(column.base);
                                }}
                              >
                                Delete rule set
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    {problem !== null && <p className="text-xs text-destructive">{problem}</p>}
                    {column.base?.mode === "shadow" && (
                      <Badge
                        variant="outline"
                        className="w-fit border-warning/40 bg-warning/10 text-warning"
                        title="Shadow mode: reports what would be replaced, forwards original requests unchanged"
                      >
                        Shadow: reports only
                      </Badge>
                    )}

                    <ul aria-label={`Clients of ${name || "the new rule set"}`} className="flex min-w-0 flex-wrap gap-1">
                      {column.draft.clients.map((client) => (
                        <li
                          key={client}
                          className="flex min-w-0 max-w-full items-center gap-0.5 rounded-full border border-border bg-background py-0.5 pl-2 pr-0.5"
                        >
                          <span className="min-w-0 break-all font-mono text-xs">{client}</span>
                          {canWrite ? (
                            <button
                              type="button"
                              aria-label={`Remove ${client} from ${name || "the new rule set"}`}
                              title={`Remove ${client}`}
                              onClick={() => onRemoveClient(column.key, client)}
                              className="shrink-0 rounded-full p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                            >
                              <X className="size-3" />
                            </button>
                          ) : (
                            <span className="w-1.5" />
                          )}
                        </li>
                      ))}
                    </ul>
                    {canWrite && (
                      <input
                        list="known-clients"
                        aria-label={`Add client to ${name || "the new rule set"}`}
                        placeholder="+ client"
                        value={inputs[column.key] ?? ""}
                        onChange={(e) => onInput(column.key, e.target.value)}
                        onKeyDown={onClientKey(column.key)}
                        className="w-full min-w-0 rounded-md border border-input bg-background px-2 py-1 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      />
                    )}
                    {clientNote !== null && clientNote.key === column.key && (
                      <p role="alert" className="text-xs text-destructive">
                        {clientNote.text}
                      </p>
                    )}
                  </div>
                </th>
              );
            })}
            <th scope="col" className="min-w-[8rem] border-l border-border p-3 text-left align-top">
              {canWrite && (
                <Button size="sm" variant="outline" onClick={onAddSet}>
                  <Plus />
                  New rule set
                </Button>
              )}
            </th>
          </tr>
        </thead>
        <tbody>
          {shownRules.length === 0 && (
            <tr className="border-t border-border">
              <td colSpan={columns.length + 2} className="p-3 text-sm text-muted-foreground">
                No rules match this search.
              </td>
            </tr>
          )}
          {groups.map(({ group, rules: members }) => (
            <Fragment key={group.id}>
              <tr className="border-t border-border bg-background/30">
                <td colSpan={columns.length + 2} className="px-1">
                  <GroupToggle
                    group={group}
                    folded={folded.has(group.id)}
                    count={members.length}
                    onToggle={() => toggleGroup(group.id)}
                  />
                </td>
              </tr>
              {!folded.has(group.id) && members.map((rule) => (
            <tr
              key={rule.id}
              // A pack rule that is off still works in the sets that include it, so only a retired one is dimmed.
              className={"border-t border-border " + ((isPackRule(rule) ? rule.retired !== true : rule.enabled) ? "" : "opacity-60")}
            >
              <th scope="row" className="sticky left-0 z-10 bg-card p-3 text-left font-normal">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="min-w-0 max-w-full truncate font-medium" title={ruleName(rule)}>{ruleName(rule)}</span>
                  <code className="font-mono text-xs text-muted-foreground">{rule.label}</code>
                  <Badge className="shrink-0" variant={rule.kind === "builtin" ? "outline" : "violet"}>
                    {isPackRule(rule) ? rule.pack : (twinPack(rule, twins) ?? KIND_TEXT[rule.kind])}
                  </Badge>
                  {rule.retired === true && <Badge variant="outline">retired</Badge>}
                </div>
                {rule.retired === true ? (
                  <p className="text-xs text-muted-foreground">Retired: no longer in any pack, never used.</p>
                ) : isPackRule(rule) ? null : (
                  !rule.enabled && <p className="text-xs text-muted-foreground">Disabled: not used until enabled on Rules.</p>
                )}
              </th>
              {columns.map((column) => {
                const locked = column.base !== null && isDefault(column.base);
                const readOnly = column.base !== null && column.base.id === null;
                // The default set has every rule except pack rules that are off (or retired).
                const checked = locked
                  ? !isPackRule(rule) || (rule.enabled && rule.retired !== true)
                  : column.draft.ruleIds.includes(rule.id);
                // A retired rule cannot be added; one a set already holds can still be removed.
                const noAdd = rule.retired === true && !checked;
                const label = `${ruleName(rule)} in ${column.draft.name || "the new rule set"}`;
                return (
                  <td
                    key={column.key}
                    title={locked ? DEFAULT_LOCK_TIP : undefined}
                    className="border-l border-border p-3 text-center"
                  >
                    {canWrite ? (
                      <input
                        type="checkbox"
                        aria-label={label}
                        checked={checked}
                        disabled={locked || readOnly || noAdd}
                        onChange={() => onToggle(column.key, rule.id)}
                        className="size-4 accent-primary"
                      />
                    ) : (
                      <span role="img" aria-label={`${label}: ${checked ? "included" : "not included"}`} className="inline-block size-4 leading-4 text-muted-foreground">
                        {checked ? "✓" : "–"}
                      </span>
                    )}
                  </td>
                );
              })}
              <td className="border-l border-border" />
            </tr>
              ))}
            </Fragment>
          ))}
        </tbody>
      </table>
      <p className="border-t border-border p-3 text-xs text-muted-foreground">
        Ticks decide which rules protect a set&apos;s clients. default always has every rule except pack rules that are
        off, so a client on another set is hushed by fewer rules, unless the set adds a pack rule.
      </p>
    </div>
  );
}
