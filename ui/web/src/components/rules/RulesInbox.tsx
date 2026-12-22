import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Plus } from "lucide-react";
import { useCanWrite } from "@/components/auth/auth-context";
import { BuiltinRuleEditor } from "@/components/rules/BuiltinRuleEditor";
import { AllowlistCard } from "@/components/rules/AllowlistCard";
import { ConfirmDialog } from "@/components/rules/ConfirmDialog";
import { CustomRuleEditor } from "@/components/rules/CustomRuleEditor";
import { RuleBuilder } from "@/components/rules/RuleBuilder";
import { RuleListPane } from "@/components/rules/RuleListPane";
import {
  builtinOfTwin,
  filterRules,
  findTwins,
  hiddenTwinIds,
  NO_SELECTS,
  NO_TWINS,
  parseRuleId,
  ruleName,
  setMemberships,
  sortRules,
  twinPack,
  type ListSelects,
  type RuleFilter,
} from "@/components/rules/rule-inbox";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { deleteRule, listRules, updateRule } from "@/lib/api";
import { RuleStats } from "@/components/rules/RuleStats";
import { listRuleSets, type RuleSet } from "@/lib/api-rule-sets";
import { duplicateRule, getRuleHits, listBuiltinRules, type BuiltinRule, type RuleHits } from "@/lib/api-rules";
import { groupOfRule } from "@/lib/label-groups";
import { displayOrder, hitKey } from "@/lib/rule-hits";
import type { Rule, RuleCreate } from "@/lib/types";
import { effectiveFolded, RULES_FOLD_KEY, useFoldedGroups } from "@/lib/use-folded-groups";
import { errorMessage } from "@/lib/utils";

// Something the user asked for that may need the unsaved edits to be discarded first.
type PendingAction = { kind: "select"; id: number } | { kind: "close" };

const NARROW_QUERY = "(max-width: 1023px)";

// The rules page as an inbox: the list on the left, the selected rule's editor on the right.
// Below the large breakpoint the editor opens in a dialog instead. Selection lives in ?rule=<id>.
export function RulesInbox() {
  const canWrite = useCanWrite();
  const [searchParams, setSearchParams] = useSearchParams();
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [builtins, setBuiltins] = useState<BuiltinRule[] | null>(null);
  const [builtinsError, setBuiltinsError] = useState<string | null>(null);
  const [hits, setHits] = useState<RuleHits>({});
  const [ruleSets, setRuleSets] = useState<RuleSet[] | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<RuleFilter>("all");
  const [selects, setSelects] = useState<ListSelects>(NO_SELECTS);
  const { folded: storedFolded, toggle: toggleGroup } = useFoldedGroups(RULES_FOLD_KEY);
  const [checked, setChecked] = useState<ReadonlySet<number>>(() => new Set<number>());
  const [bulkNote, setBulkNote] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [deleteTargets, setDeleteTargets] = useState<Rule[] | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const narrow = useNarrow();

  const loadRules = useCallback(async () => {
    try {
      setRules(await listRules());
      setLoadError(null);
    } catch (err) {
      setLoadError(errorMessage(err));
    }
  }, []);

  const loadBuiltins = useCallback(async () => {
    try {
      setBuiltins(await listBuiltinRules());
      setBuiltinsError(null);
    } catch (err) {
      setBuiltinsError(errorMessage(err));
    }
  }, []);

  // Hits and rule sets only decorate the page: when either call fails the list and the editor still work.
  useEffect(() => {
    void loadRules();
    void loadBuiltins();
    getRuleHits()
      .then(setHits)
      .catch(() => setHits({}));
    listRuleSets()
      .then(setRuleSets)
      .catch(() => setRuleSets(null));
  }, [loadRules, loadBuiltins]);

  // Grouped as the list shows them, so the default selection and the arrow keys follow what is on screen.
  // A pack twin of a built-in rule is hidden unless it is in use; it is left out of everything below.
  const twins = rules === null ? NO_TWINS : findTwins(rules);
  const hiddenTwins = hiddenTwinIds(twins, setMemberships(ruleSets));
  const sorted = rules === null ? [] : displayOrder(sortRules(rules.filter((r) => !hiddenTwins.has(r.id))));
  const visible = filterRules(sorted, filter, query, selects, { twins, sets: ruleSets });
  // A search or a filter shows its matches even inside a folded group.
  const filtering = query.trim() !== "" || filter !== "all" || selects.country !== "" || selects.group !== "";
  const folded = effectiveFolded(storedFolded, filtering);
  // The rows on screen, for the arrow keys: rows in a folded group are skipped.
  const navigable = visible.filter((r) => !folded.has(groupOfRule(r)));
  // The rule named in the URL, or the first rule when the URL names none (or a rule that no longer exists).
  // A link to a hidden twin selects the built-in rule instead.
  const linkedId = parseRuleId(searchParams.get("rule"));
  const requestedId = linkedId !== null && hiddenTwins.has(linkedId) ? builtinOfTwin(twins, linkedId) : linkedId;
  const selected = sorted.find((r) => r.id === requestedId) ?? sorted[0] ?? null;

  // Changes the selection. The unsaved flag and the notice belong to the old rule, so both are cleared.
  const choose = (id: number | null) => {
    setDirty(false);
    setNotice(null);
    setEditorOpen(true);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (id === null) next.delete("rule");
        else next.set("rule", String(id));
        return next;
      },
      { replace: true },
    );
  };

  const requestSelect = (id: number) => {
    if (id === selected?.id) {
      setEditorOpen(true);
      return;
    }
    if (dirty) {
      setPending({ kind: "select", id });
      return;
    }
    choose(id);
  };

  const requestClose = () => {
    if (dirty) setPending({ kind: "close" });
    else setEditorOpen(false);
  };

  const moveSelection = (delta: 1 | -1) => {
    if (navigable.length === 0) return;
    const index = navigable.findIndex((r) => r.id === selected?.id);
    const target =
      index === -1 ? navigable[0] : navigable[Math.min(Math.max(index + delta, 0), navigable.length - 1)];
    if (target.id !== selected?.id) requestSelect(target.id);
  };

  const confirmPending = () => {
    const action = pending;
    setPending(null);
    if (action === null) return;
    if (action.kind === "select") {
      choose(action.id);
    } else {
      setDirty(false);
      setEditorOpen(false);
    }
  };

  const replaceRule = (next: Rule) => {
    setRules((prev) => prev?.map((r) => (r.id === next.id ? next : r)) ?? prev);
  };

  const setEnabledLocally = (id: number, enabled: boolean) => {
    setRules((prev) => prev?.map((r) => (r.id === id ? { ...r, enabled } : r)) ?? prev);
  };

  // Optimistic: the switch moves at once and goes back if the server refuses.
  const toggle = async (rule: Rule, enabled: boolean) => {
    setActionError(null);
    setEnabledLocally(rule.id, enabled);
    try {
      await updateRule(rule.id, { enabled });
    } catch (err) {
      setEnabledLocally(rule.id, rule.enabled);
      setActionError(`Could not ${enabled ? "enable" : "disable"} ${ruleName(rule)}: ${errorMessage(err)}`);
    }
  };

  const checkedRules = sorted.filter((r) => checked.has(r.id));

  const setChecks = (update: (prev: Set<number>) => void) => {
    setChecked((prev) => {
      const next = new Set(prev);
      update(next);
      return next;
    });
  };

  const bulkSetEnabled = async (enabled: boolean) => {
    const targets = checkedRules;
    if (targets.length === 0) return;
    setActionError(null);
    setBulkNote(null);
    const results = await Promise.allSettled(targets.map((r) => updateRule(r.id, { enabled })));
    const failed: string[] = [];
    results.forEach((result, i) => {
      const rule = targets[i];
      if (result.status === "fulfilled") setEnabledLocally(rule.id, enabled);
      else failed.push(`${ruleName(rule)} (${errorMessage(result.reason)})`);
    });
    const done = targets.length - failed.length;
    setBulkNote(`${done} of ${targets.length} ${targets.length === 1 ? "rule" : "rules"} ${enabled ? "enabled" : "disabled"}.`);
    if (failed.length > 0) setActionError(`Could not change: ${failed.join("; ")}`);
  };

  const requestDelete = (rule: Rule) => {
    setDeleteError(null);
    setDeleteTargets([rule]);
  };

  // Built-in detectors cannot be deleted: they are left out of the bulk delete with a message.
  const requestBulkDelete = () => {
    const custom = checkedRules.filter((r) => r.kind !== "builtin");
    const skipped = checkedRules.length - custom.length;
    if (custom.length === 0) {
      setBulkNote(null);
      setActionError("Built-in detectors cannot be deleted.");
      return;
    }
    setActionError(null);
    setDeleteError(null);
    setBulkNote(
      skipped > 0 ? `${skipped} built-in ${skipped === 1 ? "detector" : "detectors"} skipped: they cannot be deleted.` : null,
    );
    setDeleteTargets(custom);
  };

  const confirmDelete = async () => {
    const targets = deleteTargets;
    if (targets === null) return;
    setDeleteBusy(true);
    setDeleteError(null);
    const results = await Promise.allSettled(targets.map((r) => deleteRule(r.id)));
    const removed = new Set<number>();
    const failed: Rule[] = [];
    const failures: string[] = [];
    results.forEach((result, i) => {
      const rule = targets[i];
      if (result.status === "fulfilled") {
        removed.add(rule.id);
      } else {
        failed.push(rule);
        failures.push(`${rule.name}: ${errorMessage(result.reason)}`);
      }
    });
    setRules((prev) => prev?.filter((r) => !removed.has(r.id)) ?? prev);
    setChecks((ids) => removed.forEach((id) => ids.delete(id)));
    if (selected !== null && removed.has(selected.id)) {
      const rest = sorted.filter((r) => !removed.has(r.id));
      choose(rest[0]?.id ?? null);
    }
    setDeleteBusy(false);
    if (failed.length === 0) {
      setDeleteTargets(null);
    } else {
      // Keep the dialog open for the rules that were not deleted, so a retry does not repeat the others.
      setDeleteTargets(failed);
      setDeleteError(failures.join("; "));
    }
  };

  // Creates the copy and selects it. Throws when the server refuses, so the editor can show the message.
  const duplicate = async (base: string, body: Omit<RuleCreate, "name">, note: string | null) => {
    const copy = await duplicateRule(base, body);
    setRules((prev) => [...(prev ?? []), copy]);
    choose(copy.id);
    setNotice(note);
  };

  // Shown in place of the list and the editor while the rules load or failed to load; the allow list stays mounted.
  const rulesStatus =
    rules !== null ? null : loadError === null ? (
      <p className="text-sm text-muted-foreground">Loading rules…</p>
    ) : (
      <div role="alert" className="grid justify-items-start gap-3 text-sm">
        <p className="text-destructive">Could not load rules: {loadError}</p>
        <Button variant="outline" size="sm" onClick={() => void loadRules()}>
          Retry
        </Button>
      </div>
    );

  const editor =
    selected === null ? (
      <p className="text-sm text-muted-foreground">Select a rule to see its details.</p>
    ) : selected.kind === "builtin" ? (
      <BuiltinRuleEditor
        key={selected.id}
        rule={selected}
        allRules={rules ?? []}
        twinPack={twinPack(selected, twins)}
        usedBySets={(ruleSets ?? [])
          .filter((s) => !s.all_rules && (s.rule_ids ?? []).includes(selected.id))
          .map((s) => s.name)}
        builtins={builtins}
        builtinsError={builtinsError}
        onToggle={(rule, enabled) => void toggle(rule, enabled)}
        onDuplicate={duplicate}
      />
    ) : (
      <CustomRuleEditor
        key={selected.id}
        rule={selected}
        onDirtyChange={setDirty}
        onChanged={replaceRule}
        onRequestDelete={requestDelete}
        onDuplicate={duplicate}
      />
    );

  const editorPane = (
    <div className="grid gap-4">
      {notice !== null && (
        <p role="status" className="rounded-md border border-border bg-background px-3 py-2 text-sm">
          {notice}
        </p>
      )}
      {editor}
      {selected !== null && <RuleStats rule={selected} series={hits[hitKey(selected)]} sets={ruleSets} />}
    </div>
  );

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted-foreground">
          Select a rule to inspect or edit it. Built-in detectors can be disabled or copied into a custom rule.
        </p>
      </div>

      {rules !== null && loadError !== null && (
        <p role="alert" className="text-sm text-destructive">
          Could not refresh rules: {loadError}
        </p>
      )}
      {actionError !== null && (
        <p role="alert" className="text-sm text-destructive">
          {actionError}
        </p>
      )}

      {/* One column (list, then editor) below xl; the two columns from xl up. */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 xl:grid-cols-[380px_minmax(0,1fr)]">
        {rulesStatus !== null ? (
          <div className="min-w-0">{rulesStatus}</div>
        ) : (
        <RuleListPane
          rules={visible}
          allRules={rules ?? []}
          ruleSets={ruleSets}
          twins={twins}
          selectedId={selected?.id ?? null}
          query={query}
          onQueryChange={setQuery}
          filter={filter}
          onFilterChange={setFilter}
          selects={selects}
          onSelectsChange={setSelects}
          folded={folded}
          onToggleGroup={toggleGroup}
          checked={checked}
          onCheck={(id, value) =>
            setChecks((ids) => {
              if (value) ids.add(id);
              else ids.delete(id);
            })
          }
          onSelectAll={(ids) => setChecked(new Set(ids))}
          onClearChecked={() => setChecked(new Set<number>())}
          onSelect={requestSelect}
          onMove={moveSelection}
          onBulkEnable={() => void bulkSetEnabled(true)}
          onBulkDisable={() => void bulkSetEnabled(false)}
          onBulkDelete={requestBulkDelete}
          canDelete={checkedRules.some((r) => r.kind !== "builtin")}
          bulkNote={bulkNote}
          hits={hits}
          action={
            canWrite ? (
              <Button onClick={() => setBuilderOpen(true)}>
                <Plus />
                New rule
              </Button>
            ) : undefined
          }
        />
        )}

        {/* Right column: editor, then the allow list. Mounted once, so the card keeps its text. */}
        <div className="grid min-w-0 gap-4 empty:hidden" data-testid="rules-right-column">
          {!narrow && rules !== null && (
            <section
              aria-label="Rule editor"
              className="min-w-0 overflow-hidden rounded-lg border border-border bg-card p-5"
            >
              {editorPane}
            </section>
          )}
          <AllowlistCard />
        </div>
      </div>

      {narrow && (
        <Dialog
          open={editorOpen && selected !== null}
          onOpenChange={(open) => {
            if (!open) requestClose();
          }}
        >
          <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
            <DialogTitle className="sr-only">{selected !== null ? ruleName(selected) : "Rule"}</DialogTitle>
            {editorPane}
          </DialogContent>
        </Dialog>
      )}

      <RuleBuilder
        open={builderOpen}
        onOpenChange={setBuilderOpen}
        editing={null}
        onSaved={() => void loadRules()}
      />

      <ConfirmDialog
        open={deleteTargets !== null}
        title={deleteTargets !== null && deleteTargets.length > 1 ? `Delete ${deleteTargets.length} rules?` : "Delete rule?"}
        description={
          deleteTargets !== null && deleteTargets.length > 1
            ? "These rules will stop matching. This cannot be undone."
            : `"${deleteTargets?.[0]?.name ?? ""}" will stop matching. This cannot be undone.`
        }
        confirmLabel="Delete"
        busy={deleteBusy}
        error={deleteError}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTargets(null)}
      />

      <ConfirmDialog
        open={pending !== null}
        title="Discard unsaved changes?"
        description={`Your changes to "${selected !== null ? ruleName(selected) : "this rule"}" will be lost.`}
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={confirmPending}
        onCancel={() => setPending(null)}
      />
    </div>
  );
}

// True below the large breakpoint. Without matchMedia (tests, old browsers) the wide layout is used.
function useNarrow(): boolean {
  const supported = typeof window !== "undefined" && typeof window.matchMedia === "function";
  const [narrow, setNarrow] = useState(() => supported && window.matchMedia(NARROW_QUERY).matches);
  useEffect(() => {
    if (!supported) return;
    const media = window.matchMedia(NARROW_QUERY);
    const onChange = () => setNarrow(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [supported]);
  return narrow;
}
