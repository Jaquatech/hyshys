import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Plus } from "lucide-react";
import { ConfirmDialog } from "@/components/rules/ConfirmDialog";
import { RuleSetEditor } from "@/components/rule-sets/RuleSetEditor";
import { RuleSetList } from "@/components/rule-sets/RuleSetList";
import { deleteDescription, DEFAULT_SET, movedNotice, orderSets, setKey } from "@/components/rule-sets/rule-set-model";
import { Button } from "@/components/ui/button";
import {
  deleteRuleSet,
  listKnownClients,
  listRuleSets,
  type KnownClient,
  type RuleSet,
  type RuleSetSaved,
} from "@/lib/api-rule-sets";
import { listRules } from "@/lib/api";
import type { Rule } from "@/lib/types";
import { errorMessage } from "@/lib/utils";

// URL value for the new-set editor (?set=new).
const NEW = "new";

// The Rule sets page as an inbox: the sets on the left, the selected set's editor on the right.
// Selection lives in ?set=<id> ("default" for a default row without an id, "new" for a new set).
export function RuleSetsInbox() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [sets, setSets] = useState<RuleSet[] | null>(null);
  const [rules, setRules] = useState<Rule[]>([]);
  const [known, setKnown] = useState<KnownClient[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RuleSet | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [loadedSets, loadedRules, loadedKnown] = await Promise.all([
        listRuleSets(),
        listRules(),
        listKnownClients(),
      ]);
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

  const requested = searchParams.get("set");
  const isNew = requested === NEW;
  // The set named in the URL, or the first set (default) when the URL names none or a set that is gone.
  const selected = sets === null || isNew ? null : (sets.find((s) => setKey(s) === requested) ?? sets[0] ?? null);
  const selectedKey = isNew ? NEW : selected !== null ? setKey(selected) : null;

  // Changes the selection. The unsaved flag and the notice belong to the old set, so both are cleared.
  const choose = (key: string | null) => {
    setDirty(false);
    setNotice(null);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (key === null) next.delete("set");
        else next.set("set", key);
        return next;
      },
      { replace: true },
    );
  };

  const requestSelect = (key: string) => {
    if (key === selectedKey) return;
    if (dirty) setPending(key);
    else choose(key);
  };

  const confirmPending = () => {
    const target = pending;
    setPending(null);
    if (target !== null) choose(target);
  };

  // The saved set replaces its old copy at once, so the editor is clean without waiting for the reload.
  const onSaved = (saved: RuleSetSaved) => {
    const { moved, ...set } = saved;
    setSets((prev) => (prev === null ? prev : orderSets([...prev.filter((s) => s.id !== set.id), set])));
    if (isNew) choose(setKey(set)); // choose() also clears the notice, so the notice is set after it
    setDirty(false);
    setNotice([`Saved ${set.name}.`, movedNotice(moved, set.name)].filter(Boolean).join(" "));
    void load();
  };

  const requestDelete = (set: RuleSet) => {
    setDeleteError(null);
    setDeleteTarget(set);
  };

  const confirmDelete = async () => {
    const target = deleteTarget;
    if (target === null || target.id === null) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await deleteRuleSet(target.id);
      setDeleteTarget(null);
      if (selected?.id === target.id) choose(null);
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

  const editor = isNew ? (
    <RuleSetEditor
      key={NEW}
      set={null}
      rules={rules}
      sets={sets}
      known={known}
      notice={notice}
      onDirtyChange={setDirty}
      onSaved={onSaved}
      onRequestDelete={requestDelete}
    />
  ) : selected !== null ? (
    <RuleSetEditor
      key={setKey(selected)}
      set={selected}
      rules={rules}
      sets={sets}
      known={known}
      notice={notice}
      onDirtyChange={setDirty}
      onSaved={onSaved}
      onRequestDelete={requestDelete}
    />
  ) : (
    <p className="text-sm text-muted-foreground">Select a rule set to see its rules and clients.</p>
  );

  return (
    <div className="grid min-w-0 gap-4">
      <p className="max-w-3xl text-sm text-muted-foreground xl:max-w-none">
        A rule set decides which rules clean a client&apos;s prompts. A client without an assignment uses{" "}
        {DEFAULT_SET}, which holds every rule. Changes reach the proxy within about a second.
      </p>

      {loadError !== null && (
        <p role="alert" className="text-sm text-destructive">
          Could not refresh rule sets: {loadError}
        </p>
      )}
      {/* The notice sits under the editor's header row; it is shown here only when no editor is open. */}
      {selected === null && !isNew && notice !== null && (
        <p role="status" className="rounded-md border border-border bg-background px-3 py-2 text-sm">
          {notice}
        </p>
      )}

      {/*
        One column (list, then editor) below lg; the list beside the editor from lg up. From xl the grid fills the
        viewport below the page header (about 13 rem: header, page padding and the sentence above), and each column
        scrolls on its own. The editor then splits into rules and clients (see RuleSetEditor).
      */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[280px_minmax(0,1fr)] xl:h-[calc(100dvh-13rem)] xl:items-stretch">
        <RuleSetList
          sets={sets}
          selectedKey={selectedKey}
          onSelect={requestSelect}
          action={
            <Button size="sm" onClick={() => requestSelect(NEW)}>
              <Plus />
              New set
            </Button>
          }
        />

        <section
          aria-label="Rule set editor"
          className="min-w-0 rounded-lg border border-border bg-card p-5 xl:flex xl:min-h-0 xl:flex-col xl:overflow-hidden"
        >
          {editor}
        </section>
      </div>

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
        open={pending !== null}
        title="Discard unsaved changes?"
        description={`Your changes to "${selected?.name ?? "this set"}" will be lost.`}
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={confirmPending}
        onCancel={() => setPending(null)}
      />
    </div>
  );
}
