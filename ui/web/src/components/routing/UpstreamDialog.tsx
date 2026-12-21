import { useState, type FormEvent } from "react";
import { slugify } from "@/components/relay/relay-model";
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
  createUpstream,
  updateUpstream,
  type Upstream,
  type UpstreamInput,
} from "@/lib/api-model-routing";
import { errorMessage } from "@/lib/utils";

interface UpstreamDialogProps {
  open: boolean;
  upstream?: Upstream;
  masterKeyConfigured: boolean;
  onClose: () => void;
  onSaved: () => void;
}

export function UpstreamDialog({
  open,
  upstream,
  masterKeyConfigured,
  onClose,
  onSaved,
}: UpstreamDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        {open && (
          <UpstreamForm
            upstream={upstream}
            masterKeyConfigured={masterKeyConfigured}
            onClose={onClose}
            onSaved={onSaved}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function UpstreamForm({
  upstream,
  masterKeyConfigured,
  onClose,
  onSaved,
}: Omit<UpstreamDialogProps, "open">) {
  const editing = upstream !== undefined;
  const [name, setName] = useState(upstream?.name ?? "");
  const [id, setId] = useState(upstream?.id ?? "");
  const [idTouched, setIdTouched] = useState(false);
  const [baseUrl, setBaseUrl] = useState(upstream?.base_url ?? "");
  const [apiKey, setApiKey] = useState("");
  const [clearApiKey, setClearApiKey] = useState(false);
  const [maxConcurrent, setMaxConcurrent] = useState(String(upstream?.max_concurrent ?? 0));
  const [maxQueue, setMaxQueue] = useState(String(upstream?.max_queue ?? 32));
  const [queueTimeout, setQueueTimeout] = useState(String(upstream?.queue_timeout_s ?? 60));
  const [enabled, setEnabled] = useState(upstream?.enabled ?? true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onName = (value: string) => {
    setName(value);
    if (!editing && !idTouched) setId(slugify(value));
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const conc = maxConcurrent.trim() === "" ? NaN : Number(maxConcurrent);
    const queue = maxQueue.trim() === "" ? NaN : Number(maxQueue);
    const timeout = queueTimeout.trim() === "" ? NaN : Number(queueTimeout);
    if (Number.isNaN(conc) || Number.isNaN(queue) || Number.isNaN(timeout)) {
      setError("Concurrency, queue size, and queue timeout must be whole numbers");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (upstream === undefined) {
        const body: UpstreamInput = {
          id: id.trim(),
          name: name.trim(),
          base_url: baseUrl.trim(),
          max_concurrent: conc,
          max_queue: queue,
          queue_timeout_s: timeout,
          enabled,
        };
        if (apiKey.trim() !== "") body.api_key = apiKey.trim();
        await createUpstream(body);
      } else {
        const body: UpstreamInput = {};
        if (name.trim() !== upstream.name) body.name = name.trim();
        if (baseUrl.trim() !== upstream.base_url) body.base_url = baseUrl.trim();
        if (conc !== upstream.max_concurrent) body.max_concurrent = conc;
        if (queue !== upstream.max_queue) body.max_queue = queue;
        if (timeout !== upstream.queue_timeout_s) body.queue_timeout_s = timeout;
        if (enabled !== upstream.enabled) body.enabled = enabled;
        if (clearApiKey) body.clear_api_key = true;
        else if (apiKey.trim() !== "") body.api_key = apiKey.trim();
        await updateUpstream(upstream.id, body);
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
        <DialogTitle>{editing ? `Edit ${upstream.name}` : "New upstream"}</DialogTitle>
        <DialogDescription>
          Define a local model server (such as Ollama) or cloud provider target for model routing.
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={submit} className="grid gap-4" noValidate>
        <div className="grid gap-2">
          <Label htmlFor="upstream-name">Name</Label>
          <Input
            id="upstream-name"
            value={name}
            disabled={busy}
            onChange={(e) => onName(e.target.value)}
            placeholder="Local Ollama"
            autoComplete="off"
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="upstream-id">Upstream id</Label>
          <Input
            id="upstream-id"
            value={id}
            readOnly={editing}
            disabled={busy}
            onChange={(e) => {
              setIdTouched(true);
              setId(e.target.value);
            }}
            placeholder="ollama-local"
            autoComplete="off"
            spellCheck={false}
          />
          <p className="text-xs text-muted-foreground">
            a-z, 0-9 or -, up to 40 characters.{editing ? " It cannot be changed." : ""}
          </p>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="upstream-base-url">Base URL</Label>
          <Input
            id="upstream-base-url"
            value={baseUrl}
            disabled={busy}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="http://127.0.0.1:11434"
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="upstream-api-key">API key (optional)</Label>
          <Input
            id="upstream-api-key"
            type="password"
            value={apiKey}
            disabled={busy || !masterKeyConfigured || clearApiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={
              !masterKeyConfigured
                ? "Set HYSHYS_MASTER_KEY in .env to save API keys"
                : upstream?.has_key
                  ? "Saved — leave blank to keep"
                  : "Leave blank for local upstreams"
            }
            autoComplete="new-password"
          />
          <p className="text-xs text-muted-foreground">
            Encrypted at rest with AES-256-GCM using <code className="font-mono">HYSHYS_MASTER_KEY</code>. Never
            returned by the API or exported.
          </p>
        </div>
        {editing && upstream.has_key && (
          <div className="flex items-start justify-between gap-4">
            <div className="grid gap-1">
              <Label htmlFor="upstream-clear-key">Clear saved API key</Label>
              <p className="text-xs text-muted-foreground">Removes the encrypted key stored for this upstream.</p>
            </div>
            <Switch
              id="upstream-clear-key"
              checked={clearApiKey}
              disabled={busy}
              onCheckedChange={setClearApiKey}
            />
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="grid gap-2">
            <Label htmlFor="upstream-max-concurrent">Max concurrent</Label>
            <Input
              id="upstream-max-concurrent"
              inputMode="numeric"
              value={maxConcurrent}
              disabled={busy}
              onChange={(e) => setMaxConcurrent(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">0 = unlimited.</p>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="upstream-max-queue">Max queue</Label>
            <Input
              id="upstream-max-queue"
              inputMode="numeric"
              value={maxQueue}
              disabled={busy}
              onChange={(e) => setMaxQueue(e.target.value)}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="upstream-queue-timeout">Queue timeout (s)</Label>
            <Input
              id="upstream-queue-timeout"
              inputMode="numeric"
              value={queueTimeout}
              disabled={busy}
              onChange={(e) => setQueueTimeout(e.target.value)}
            />
          </div>
        </div>
        <div className="flex items-start justify-between gap-4">
          <Label htmlFor="upstream-enabled">Enabled</Label>
          <Switch id="upstream-enabled" checked={enabled} disabled={busy} onCheckedChange={setEnabled} />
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
            {busy ? "Saving…" : editing ? "Save" : "Create upstream"}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
