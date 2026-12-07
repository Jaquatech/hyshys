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
  RELAY_METHODS,
  createRelayRoute,
  updateRelayRoute,
  type RelayRoute,
  type RelayRouteInput,
} from "@/lib/api-relay";
import type { RuleSet } from "@/lib/api-rule-sets";
import { errorMessage } from "@/lib/utils";
import { sameMethods, slugify } from "./relay-model";

interface RouteDialogProps {
  open: boolean;
  // The route to change; unset for a new route.
  route?: RelayRoute;
  ruleSets: RuleSet[];
  onClose: () => void;
  onSaved: () => void;
}

const SELECT_CLASS =
  "h-9 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

export function RouteDialog({ open, route, ruleSets, onClose, onSaved }: RouteDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        {open && <RouteForm route={route} ruleSets={ruleSets} onClose={onClose} onSaved={onSaved} />}
      </DialogContent>
    </Dialog>
  );
}

// Lives inside the dialog, so reopening it starts from the route (or empty defaults).
function RouteForm({ route, ruleSets, onClose, onSaved }: Omit<RouteDialogProps, "open">) {
  const editing = route !== undefined;
  const [name, setName] = useState(route?.name ?? "");
  const [id, setId] = useState(route?.id ?? "");
  const [idTouched, setIdTouched] = useState(false);
  const [targetUrl, setTargetUrl] = useState(route?.target_url ?? "");
  const [methods, setMethods] = useState<string[]>(route?.methods ?? ["POST", "PUT", "PATCH"]);
  const [ruleSetId, setRuleSetId] = useState<number | null>(route?.rule_set_id ?? null);
  const [useClientSet, setUseClientSet] = useState(route?.use_client_set ?? false);
  const [requireKey, setRequireKey] = useState(route?.require_key ?? false);
  const [dryRun, setDryRun] = useState(route?.dry_run ?? false);
  const [enabled, setEnabled] = useState(route?.enabled ?? true);
  const [maxBody, setMaxBody] = useState(String(route?.max_body_kb ?? 1024));
  const [timeout, setTimeoutS] = useState(String(route?.timeout_s ?? 30));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onName = (value: string) => {
    setName(value);
    if (!editing && !idTouched) setId(slugify(value));
  };

  const toggleMethod = (method: string, checked: boolean) =>
    setMethods((current) =>
      RELAY_METHODS.filter((m) => (m === method ? checked : current.includes(m))),
    );

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const kb = Number(maxBody);
    const secs = Number(timeout);
    const fields: RelayRouteInput = {
      name: name.trim(),
      target_url: targetUrl.trim(),
      methods,
      rule_set_id: ruleSetId,
      use_client_set: useClientSet,
      require_key: requireKey,
      dry_run: dryRun,
      enabled,
      max_body_kb: maxBody.trim() === "" ? NaN : kb,
      timeout_s: timeout.trim() === "" ? NaN : secs,
    };
    if (Number.isNaN(fields.max_body_kb) || Number.isNaN(fields.timeout_s)) {
      setError("Max body size and timeout must be whole numbers");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (route === undefined) {
        await createRelayRoute({ id: id.trim(), ...fields });
      } else {
        const body: RelayRouteInput = {};
        if (fields.name !== route.name) body.name = fields.name;
        if (fields.target_url !== route.target_url) body.target_url = fields.target_url;
        if (!sameMethods(methods, route.methods)) body.methods = methods;
        if (fields.rule_set_id !== route.rule_set_id) body.rule_set_id = fields.rule_set_id;
        if (fields.use_client_set !== route.use_client_set) body.use_client_set = fields.use_client_set;
        if (fields.require_key !== route.require_key) body.require_key = fields.require_key;
        if (fields.dry_run !== route.dry_run) body.dry_run = fields.dry_run;
        if (fields.enabled !== route.enabled) body.enabled = fields.enabled;
        if (fields.max_body_kb !== route.max_body_kb) body.max_body_kb = fields.max_body_kb;
        if (fields.timeout_s !== route.timeout_s) body.timeout_s = fields.timeout_s;
        await updateRelayRoute(route.id, body);
      }
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{editing ? `Edit ${route.name}` : "New route"}</DialogTitle>
        <DialogDescription>
          Messages sent to this route are cleaned with your rules and passed on to the target.
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={submit} className="grid gap-4" noValidate>
        <div className="grid gap-2">
          <Label htmlFor="route-name">Name</Label>
          <Input
            id="route-name"
            value={name}
            disabled={busy}
            onChange={(event) => onName(event.target.value)}
            placeholder="Service desk to analytics"
            autoComplete="off"
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="route-id">Route id</Label>
          <Input
            id="route-id"
            value={id}
            readOnly={editing}
            disabled={busy}
            onChange={(event) => {
              setIdTouched(true);
              setId(event.target.value);
            }}
            placeholder="service-desk"
            autoComplete="off"
            spellCheck={false}
          />
          <p className="text-xs text-muted-foreground">
            Part of the URL clients call. a-z, 0-9 or -, up to 40 characters.{editing ? " It cannot be changed." : ""}
          </p>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="route-target">Target URL</Label>
          <Input
            id="route-target"
            value={targetUrl}
            disabled={busy}
            onChange={(event) => setTargetUrl(event.target.value)}
            placeholder="https://api.example.com/v1"
            autoComplete="off"
            spellCheck={false}
          />
          <p className="text-xs text-muted-foreground">Where cleaned messages are sent. Only admins can set it.</p>
        </div>
        <fieldset className="grid gap-2" disabled={busy}>
          <legend className="mb-2 text-sm font-medium">Methods</legend>
          <div className="flex flex-wrap gap-4">
            {RELAY_METHODS.map((method) => (
              <label key={method} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={methods.includes(method)}
                  onChange={(event) => toggleMethod(method, event.target.checked)}
                  className="size-4 accent-primary"
                />
                {method}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-2">
          <Label htmlFor="route-rule-set">Rule set</Label>
          <select
            id="route-rule-set"
            className={SELECT_CLASS}
            value={ruleSetId === null ? "" : String(ruleSetId)}
            disabled={busy}
            onChange={(event) => setRuleSetId(event.target.value === "" ? null : Number(event.target.value))}
          >
            <option value="">default (every rule)</option>
            {ruleSets
              .filter((set) => set.id !== null && set.name !== "default")
              .map((set) => (
                <option key={set.id} value={String(set.id)}>
                  {set.name}
                </option>
              ))}
          </select>
        </div>
        <SwitchRow
          id="route-use-client-set"
          label="Use the caller's rule set"
          checked={useClientSet}
          disabled={busy}
          onChange={setUseClientSet}
          help="When the caller's HysHys key belongs to a client that has a rule set, that set is used. Otherwise the set chosen above is used."
        />

        <SwitchRow
          id="route-require-key"
          label="Require HysHys key"
          checked={requireKey}
          disabled={busy}
          onChange={setRequireKey}
          help="Clients must send a HysHys key in the X-HysHys-Key header. Create keys on the Clients page. Your target's own authentication is separate and passes through untouched."
        />
        <SwitchRow
          id="route-dry-run"
          label="Dry run"
          checked={dryRun}
          disabled={busy}
          onChange={setDryRun}
          help="Clean and show the result in the Inspector, but do not send anything"
        />
        <SwitchRow id="route-enabled" label="Enabled" checked={enabled} disabled={busy} onChange={setEnabled} />

        <details className="grid gap-3 rounded-md border border-border px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium">Advanced</summary>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="route-max-body">Max body size (KiB)</Label>
              <Input
                id="route-max-body"
                inputMode="numeric"
                value={maxBody}
                disabled={busy}
                onChange={(event) => setMaxBody(event.target.value)}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="route-timeout">Timeout (s)</Label>
              <Input
                id="route-timeout"
                inputMode="numeric"
                value={timeout}
                disabled={busy}
                onChange={(event) => setTimeoutS(event.target.value)}
              />
            </div>
          </div>
        </details>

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

interface SwitchRowProps {
  id: string;
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (next: boolean) => void;
  help?: string;
}

function SwitchRow({ id, label, checked, disabled, onChange, help }: SwitchRowProps) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="grid gap-1">
        <Label htmlFor={id}>{label}</Label>
        {help !== undefined && <p className="text-xs text-muted-foreground">{help}</p>}
      </div>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}
