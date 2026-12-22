import { useCallback, useEffect, useState } from "react";
import { ConfirmDialog } from "@/components/rules/ConfirmDialog";
import { useCanWrite } from "@/components/auth/auth-context";
import { RuleSetMatrix } from "@/components/rule-sets/RuleSetMatrix";
import { useLeaveGuard } from "@/components/rule-sets/use-leave-guard";
import {
  assignClient,
  buildColumns,
  changesLabel,
  clientError,
  countChanges,
  CLIENT_HINT,
  DEFAULT_SET,
  deleteDescription,
  isDefault,
  movedNotice,
  newKey,
  planProblem,
  removeNew,
  renameSet,
  savePlan,
  setKey,
  toggleRule,
  unassignClient,
  type Drafts,
} from "@/components/rule-sets/rule-set-model";
import { Button } from "@/components/ui/button";
import {
  createRuleSet,
  deleteRuleSet,
  listKnownClients,
  listRuleSets,
  updateRuleSet,
  type KnownClient,
  type MovedClient,
  type RuleSet,
} from "@/lib/api-rule-sets";
import { listRules } from "@/lib/api";
import type { Rule } from "@/lib/types";
import { errorMessage } from "@/lib/utils";

// The Rule sets page: one matrix (rules by sets) with one draft for every edit. A sticky bar shows the number of
// changes with Save and Discard; Ctrl+S saves. Deleting a set is its own confirmed action, not part of the draft.
export function RuleSetsInbox() {
  const canWrite = useCanWrite();
  const [sets, setSets] = useState<RuleSet[] | null>(null);
  const [rules, setRules] = useState<Rule[]>([]);
  const [known, setKnown] = useState<KnownClient[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Drafts>({});
  const [newKeys, setNewKeys] = useState<string[]>([]);
  const [nextNew, setNextNew] = useState(1);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [clientNote, setClientNote] = useState<{ key: string; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RuleSet | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [enforceTarget, setEnforceTarget] = useState<RuleSet | null>(null);
  const [enforceBusy, setEnforceBusy] = useState(false);
  const [enforceError, setEnforceError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [loadedSets, loadedRules, loadedKnown] = await Promise.all([listRuleSets(), listRules(), listKnownClients()]);
      setSets(loadedSets);
      setRules(loadedRules);
      setKnown(loadedKnown);
      setLoadError(null);
    } catch (err) {
      setLoadError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const columns = buildColumns(sets ?? [], drafts, newKeys);
  const pendingInputs = Object.values(inputs).filter((text) => text.trim() !== "").length;
  const changes = countChanges(columns) + pendingInputs;
  const dirty = changes > 0;
  const problem = planProblem(columns);
  const canSave = dirty && !saving && canWrite && problem === null;
  const guard = useLeaveGuard(dirty);

  const discard = () => {
    setDrafts({});
    setNewKeys([]);
    setInputs({});
    setClientNote(null);
    setSaveError(null);
  };

  const addSet = () => {
    const key = newKey(nextNew);
    setNextNew(nextNew + 1);
    setNewKeys((keys) => [...keys, key]);
    setNotice(null);
  };

  const addClient = (key: string) => {
    const text = (inputs[key] ?? "").trim();
    if (text === "") return;
    const bad = clientError(text);
    if (bad !== null) {
      setClientNote({ key, text: bad });
      return;
    }
    setDrafts(assignClient(columns, drafts, key, text));
    setInputs((prev) => ({ ...prev, [key]: "" }));
    setClientNote(null);
  };

  // Saves every changed set, one request each: updates first, then new sets. A non-empty add-client field is added
  // first (an invalid one stops the save with its message). On an error the sets already saved stay saved and the
  // rest stay in the draft.
  const save = async () => {
    let working = drafts;
    for (const column of columns) {
      const text = (inputs[column.key] ?? "").trim();
      if (text === "") continue;
      const bad = clientError(text);
      if (bad !== null) {
        setClientNote({ key: column.key, text: bad });
        return;
      }
      working = assignClient(buildColumns(sets ?? [], working, newKeys), working, column.key, text);
    }
    const plan = savePlan(buildColumns(sets ?? [], working, newKeys));
    setDrafts(working);
    setInputs({});
    setClientNote(null);
    setSaving(true);
    setSaveError(null);
    setNotice(null);
    const saved: string[] = [];
    const moved: { target: string; list: MovedClient[] }[] = [];
    try {
      for (const step of plan) {
        try {
          const result =
            step.id === null ? await createRuleSet(step.body) : await updateRuleSet(step.id, step.body);
          saved.push(result.name);
          if (result.moved.length > 0) moved.push({ target: result.name, list: result.moved });
          const { moved: _moved, ...set } = result;
          setSets((prev) => (prev === null ? prev : [...prev.filter((s) => s.id !== set.id), set]));
          setDrafts((prev) => {
            const { [step.key]: _gone, ...rest } = prev;
            return rest;
          });
          setNewKeys((keys) => keys.filter((k) => k !== step.key));
        } catch (err) {
          setSaveError(`Could not save ${step.name || "the new rule set"}: ${errorMessage(err)}`);
          return;
        }
      }
    } finally {
      setSaving(false);
      if (saved.length > 0) {
        const lines = [`Saved ${saved.join(", ")}.`, ...moved.map((m) => movedNotice(m.list, m.target))];
        setNotice(lines.filter(Boolean).join(" "));
        void load();
      }
    }
  };

  // Ctrl+S (Cmd+S on macOS) saves, as the Save button does. Always taken over while there is something to save, so
  // the browser's own "save page" dialog does not open.
  useEffect(() => {
    if (!dirty) return;
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (canSave) void save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const requestMode = async (target: RuleSet, nextMode: "enforce" | "shadow") => {
    if (target.id === null) return;
    if (nextMode === "enforce") {
      setEnforceError(null);
      setEnforceTarget(target);
      return;
    }
    try {
      const updated = await updateRuleSet(target.id, {
        name: target.name,
        rule_ids: target.rule_ids,
        clients: target.clients,
        mode: "shadow",
      });
      const { moved: _moved, ...set } = updated;
      setSets((prev) => (prev === null ? prev : prev.map((s) => (s.id === set.id ? set : s))));
      setNotice(`${target.name} is now in shadow mode (reports only).`);
    } catch (err) {
      setSaveError(`Could not switch ${target.name} to shadow mode: ${errorMessage(err)}`);
    }
  };

  const confirmEnforce = async () => {
    const target = enforceTarget;
    if (target === null || target.id === null) return;
    setEnforceBusy(true);
    setEnforceError(null);
    try {
      const updated = await updateRuleSet(target.id, {
        name: target.name,
        rule_ids: target.rule_ids,
        clients: target.clients,
        mode: "enforce",
        confirm: true,
      });
      const { moved: _moved, ...set } = updated;
      setSets((prev) => (prev === null ? prev : prev.map((s) => (s.id === set.id ? set : s))));
      setEnforceTarget(null);
      setNotice(`${target.name} is now enforcing rules.`);
    } catch (err) {
      setEnforceError(errorMessage(err));
    } finally {
      setEnforceBusy(false);
    }
  };

  const confirmDelete = async () => {
    const target = deleteTarget;
    if (target === null || target.id === null) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await deleteRuleSet(target.id);
      setDeleteTarget(null);
      // Edits to the deleted set are gone with it. Its clients fall back to default on the server.
      const key = setKey(target);
      setDrafts((prev) => {
        const { [key]: _gone, ...rest } = prev;
        return rest;
      });
      const fallback = target.clients.length > 0 ? ` ${target.clients.join(", ")} now use ${DEFAULT_SET}.` : "";
      setNotice(`Deleted ${target.name}.${fallback}`);
      void load();
    } catch (err) {
      setDeleteError(errorMessage(err));
    } finally {
      setDeleteBusy(false);
    }
  };

  if (sets === null) {
    return loadError === null ? (
      <p className="text-sm text-muted-foreground">Loading rule sets…</p>
    ) : (
      <div role="alert" className="grid justify-items-start gap-3 text-sm">
        <p className="text-destructive">Could not load rule sets: {loadError}</p>
        <Button variant="outline" size="sm" onClick={() => void load()}>
          Retry
        </Button>
      </div>
    );
  }

  const readOnlyDefault = sets.some((s) => isDefault(s) && s.id === null);
  const emptySets = columns.filter(
    (c) => !(c.base !== null && isDefault(c.base)) && c.draft.ruleIds.length === 0 && c.draft.name.trim() !== "",
  );

  return (
    <div className="grid min-w-0 gap-4">
      {loadError !== null && (
        <p role="alert" className="text-sm text-destructive">
          Could not refresh rule sets: {loadError}
        </p>
      )}
      {notice !== null && (
        <p role="status" className="rounded-md border border-border bg-background px-3 py-2 text-sm">
          {notice}
        </p>
      )}
      {saveError !== null && (
        <p role="alert" className="text-sm text-destructive">
          {saveError}
        </p>
      )}
      {readOnlyDefault && (
        <p role="status" className="rounded-md border border-border bg-background px-3 py-2 text-sm">
          The database has no default row (the proxy has not run since rule sets were added), so the default column
          cannot be changed here. Clients without an assignment use default.
        </p>
      )}
      {emptySets.map((c) => (
        <p key={c.key} role="status" className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
          No rules are ticked for {c.draft.name}: its clients are not cleaned at all.
        </p>
      ))}

      <RuleSetMatrix
        columns={columns}
        rules={rules}
        known={known}
        inputs={inputs}
        clientNote={clientNote}
        canWrite={canWrite}
        onToggle={(key, ruleId) => setDrafts(toggleRule(columns, drafts, key, ruleId))}
        onRename={(key, name) => setDrafts(renameSet(columns, drafts, key, name))}
        onInput={(key, text) => {
          setInputs((prev) => ({ ...prev, [key]: text }));
          setClientNote(null);
        }}
        onAddClient={addClient}
        onRemoveClient={(key, client) => setDrafts(unassignClient(columns, drafts, key, client))}
        onRemoveNew={(key) => {
          setDrafts(removeNew(columns, drafts, key));
          setNewKeys((keys) => keys.filter((k) => k !== key));
          setInputs((prev) => {
            const { [key]: _gone, ...rest } = prev;
            return rest;
          });
          setClientNote((note) => (note?.key === key ? null : note));
        }}
        onRequestDelete={(set) => {
          setDeleteError(null);
          setDeleteTarget(set);
        }}
        onRequestMode={(set, mode) => void requestMode(set, mode)}
        onAddSet={addSet}
      />
      <p className="text-xs text-muted-foreground">
        A client has one set: adding it to a set moves it from the set it was on. Client names ({CLIENT_HINT}). Changes
        reach the proxy within about a second after Save.
      </p>

      {dirty && (
        <div
          role="region"
          aria-label="Unsaved changes"
          className="glass-panel sticky bottom-4 z-20 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-popover px-4 py-3 shadow-lg"
        >
          <p role="status" className="mr-auto text-sm">
            <span className="font-medium">{changesLabel(changes)}</span>
            {problem !== null && <span className="ml-2 text-muted-foreground">{problem}</span>}
          </p>
          <Button variant="outline" onClick={discard} disabled={saving}>
            Discard
          </Button>
          <Button
            onClick={() => void save()}
            disabled={!canSave}
            title={problem ?? undefined}
          >
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      )}

      <ConfirmDialog
        open={enforceTarget !== null}
        title="Switch rule set to enforce?"
        description={
          enforceTarget !== null
            ? `${enforceTarget.name} will start replacing detected values in live requests instead of only reporting counts.`
            : ""
        }
        confirmLabel="Enforce"
        busy={enforceBusy}
        error={enforceError}
        onConfirm={() => void confirmEnforce()}
        onCancel={() => setEnforceTarget(null)}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete rule set?"
        description={deleteTarget !== null ? deleteDescription(deleteTarget) : ""}
        confirmLabel="Delete"
        busy={deleteBusy}
        error={deleteError}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />

      <ConfirmDialog
        open={guard.pendingHref !== null}
        title="Discard unsaved changes?"
        description="Your changes to the rule sets will be lost."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={guard.leave}
        onCancel={guard.stay}
      />
    </div>
  );
}
