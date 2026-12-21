import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  createModelRoute,
  updateModelRoute,
  type ModelRoute,
  type ModelRouteInput,
  type Upstream,
} from "@/lib/api-model-routing";
import type { RuleSet } from "@/lib/api-rule-sets";
import { errorMessage } from "@/lib/utils";

interface ModelRouteDialogProps {
  open: boolean;
  route?: ModelRoute;
  upstreams: Upstream[];
  ruleSets: RuleSet[];
  onClose: () => void;
  onSaved: () => void;
}

const SELECT_CLASS =
  "h-9 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

export function ModelRouteDialog({
  open,
  route,
  upstreams,
  ruleSets,
  onClose,
  onSaved,
}: ModelRouteDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        {open && (
          <ModelRouteForm
            route={route}
            upstreams={upstreams}
            ruleSets={ruleSets}
            onClose={onClose}
            onSaved={onSaved}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ModelRouteForm({
  route,
  upstreams,
  ruleSets,
  onClose,
  onSaved,
}: Omit<ModelRouteDialogProps, "open">) {
  const editing = route !== undefined;
  const [pattern, setPattern] = useState(route?.pattern ?? "");
  const [upstreamId, setUpstreamId] = useState(route?.upstream_id ?? upstreams[0]?.id ?? "");
  const [ruleSetId, setRuleSetId] = useState<number | null>(route?.rule_set_id ?? null);
  const [enabled, setEnabled] = useState(route?.enabled ?? true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body: ModelRouteInput = {
        pattern: pattern.trim(),
        upstream_id: upstreamId,
        rule_set_id: ruleSetId,
        enabled,
      };
      if (route === undefined) await createModelRoute(body);
      else await updateModelRoute(route.id, body);
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{editing ? `Edit ${route.pattern}` : "New model route"}</DialogTitle>
        <DialogDescription>
          Route an exact model name (<code className="font-mono">llama3.2</code>), a prefix (
          <code className="font-mono">qwen*</code>), or all models (<code className="font-mono">*</code>) to an
          upstream.
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={submit} className="grid gap-4" noValidate>
        <div className="grid gap-2">
          <Label htmlFor="model-route-pattern">Model pattern</Label>
          <Input
            id="model-route-pattern"
            value={pattern}
            disabled={busy}
            onChange={(e) => setPattern(e.target.value)}
            placeholder="llama3.2 or claude-* or *"
            autoComplete="off"
            spellCheck={false}
          />
          <p className="text-xs text-muted-foreground">Wildcard * is allowed only at the end.</p>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="model-route-upstream">Upstream</Label>
          <select
            id="model-route-upstream"
            className={SELECT_CLASS}
            value={upstreamId}
            disabled={busy}
            onChange={(e) => setUpstreamId(e.target.value)}
          >
            {upstreams.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} ({u.id})
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="model-route-rule-set">Rule set</Label>
          <select
            id="model-route-rule-set"
            className={SELECT_CLASS}
            value={ruleSetId === null ? "" : String(ruleSetId)}
            disabled={busy}
            onChange={(e) => setRuleSetId(e.target.value === "" ? null : Number(e.target.value))}
          >
            <option value="">Caller's rule set (default)</option>
            {ruleSets
              .filter((s) => s.id !== null && s.name !== "default")
              .map((s) => (
                <option key={s.id} value={String(s.id)}>
                  {s.name}
                </option>
              ))}
          </select>
        </div>
        <div className="flex items-start justify-between gap-4">
          <Label htmlFor="model-route-enabled">Enabled</Label>
          <Switch id="model-route-enabled" checked={enabled} disabled={busy} onCheckedChange={setEnabled} />
        </div>
        {error !== null && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Saving…" : editing ? "Save" : "Create route"}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
