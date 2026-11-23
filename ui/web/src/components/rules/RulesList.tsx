import { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { RuleBuilder } from "@/components/rules/RuleBuilder";
import { RulesTable } from "@/components/rules/RulesTable";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { deleteRule, listRules, updateRule } from "@/lib/api";
import type { Rule, RuleKind } from "@/lib/types";
import { errorMessage } from "@/lib/utils";

// Engine order: keyword rules, then regex rules (each by creation), then built-in detectors.
const RANK: Record<RuleKind, number> = { keyword: 0, regex: 1, builtin: 2 };

export function sortRules(rules: Rule[]): Rule[] {
  return [...rules].sort((a, b) => RANK[a.kind] - RANK[b.kind] || a.id - b.id);
}

// The rules page: lists every rule, toggles and deletes them, and opens the guided builder.
export function RulesList() {
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [editing, setEditing] = useState<Rule | null>(null);
  const [deleting, setDeleting] = useState<Rule | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRules(await listRules());
      setLoadError(null);
    } catch (err) {
      setLoadError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Optimistic: the switch moves at once and goes back to its previous value if the server refuses.
  const toggle = async (rule: Rule, enabled: boolean) => {
    setActionError(null);
    const setEnabled = (value: boolean) =>
      setRules((prev) => prev?.map((r) => (r.id === rule.id ? { ...r, enabled: value } : r)) ?? prev);
    setEnabled(enabled);
    try {
      await updateRule(rule.id, { enabled });
    } catch (err) {
      setEnabled(rule.enabled);
      setActionError(`Could not ${enabled ? "enable" : "disable"} ${rule.name}: ${errorMessage(err)}`);
    }
  };

  const confirmDelete = async () => {
    if (deleting === null) return;
    const target = deleting;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await deleteRule(target.id);
      setRules((prev) => prev?.filter((r) => r.id !== target.id) ?? prev);
      setDeleting(null);
    } catch (err) {
      setDeleteError(errorMessage(err));
    } finally {
      setDeleteBusy(false);
    }
  };

  const openNew = () => {
    setEditing(null);
    setBuilderOpen(true);
  };

  const openEdit = (rule: Rule) => {
    setEditing(rule);
    setBuilderOpen(true);
  };

  if (rules === null) {
    return loadError === null ? (
      <p className="text-sm text-muted-foreground">Loading rules…</p>
    ) : (
      <div role="alert" className="grid justify-items-start gap-3 text-sm">
        <p className="text-destructive">Could not load rules: {loadError}</p>
        <Button variant="outline" size="sm" onClick={() => void load()}>
          Retry
        </Button>
      </div>
    );
  }

  const sorted = sortRules(rules);
  const customCount = rules.filter((r) => r.kind !== "builtin").length;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted-foreground">
          Earlier rules win when matches overlap. Custom rules run before the built-in detectors.
        </p>
        <Button onClick={openNew}>
          <Plus />
          New rule
        </Button>
      </div>

      {loadError !== null && (
        <p role="alert" className="text-sm text-destructive">
          Could not refresh rules: {loadError}
        </p>
      )}
      {actionError !== null && (
        <p role="alert" className="text-sm text-destructive">
          {actionError}
        </p>
      )}

      {customCount === 0 && (
        <div className="grid justify-items-start gap-3 rounded-lg border border-dashed border-border bg-card p-5">
          <div>
            <p className="font-medium">No custom rules yet</p>
            <p className="text-sm text-muted-foreground">
              The built-in detectors already cover common secrets, cards and identifiers. Add a rule for anything
              else you want hidden.
            </p>
          </div>
          <Button variant="secondary" onClick={openNew}>
            Create your first rule
          </Button>
        </div>
      )}

      <RulesTable
        rules={sorted}
        onToggle={(rule, enabled) => void toggle(rule, enabled)}
        onEdit={openEdit}
        onDelete={(rule) => {
          setDeleteError(null);
          setDeleting(rule);
        }}
      />

      <RuleBuilder
        open={builderOpen}
        onOpenChange={setBuilderOpen}
        editing={editing}
        onSaved={() => void load()}
      />

      <Dialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open && !deleteBusy) setDeleting(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete rule?</DialogTitle>
            <DialogDescription>
              {`"${deleting?.name ?? ""}" will stop matching. This cannot be undone.`}
            </DialogDescription>
          </DialogHeader>
          {deleteError !== null && (
            <p role="alert" className="text-sm text-destructive">
              {deleteError}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)} disabled={deleteBusy}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => void confirmDelete()} disabled={deleteBusy}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
