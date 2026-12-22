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

const SELECT_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";
import {
  createModelRoute,
  createUpstream,
  testUpstreamConnection,
  updateUpstream,
  type ProviderType,
  type TestUpstreamResult,
  type Upstream,
  type UpstreamInput,
} from "@/lib/api-model-routing";
import { errorMessage } from "@/lib/utils";

interface ProviderPreset {
  type: ProviderType;
  label: string;
  defaultName: string;
  defaultId: string;
  defaultUrl: string;
  defaultRoutePattern: string;
  hint: string;
}

const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    type: "ollama",
    label: "Ollama (local or cloud)",
    defaultName: "Local Ollama",
    defaultId: "ollama-local",
    defaultUrl: "http://127.0.0.1:11434",
    defaultRoutePattern: "llama*",
    hint: "In Docker on Windows/macOS, use http://host.docker.internal:11434 to reach Ollama on the host.",
  },
  {
    type: "anthropic",
    label: "Anthropic API",
    defaultName: "Anthropic",
    defaultId: "anthropic",
    defaultUrl: "https://api.anthropic.com",
    defaultRoutePattern: "claude*",
    hint: "Uses x-api-key header. Trailing /v1 is stripped automatically.",
  },
  {
    type: "openai",
    label: "OpenAI-compatible",
    defaultName: "OpenAI",
    defaultId: "openai",
    defaultUrl: "https://api.openai.com",
    defaultRoutePattern: "gpt*",
    hint: "Uses Authorization: Bearer key. Trailing /v1 is stripped automatically.",
  },
  {
    type: "local-openai",
    label: "Local GPU server (vLLM / LM Studio)",
    defaultName: "Local GPU",
    defaultId: "local-gpu",
    defaultUrl: "http://127.0.0.1:1234",
    defaultRoutePattern: "",
    hint: "Compatible with vLLM (:8000), LM Studio (:1234), and llama.cpp server (:8080).",
  },
];

const OLLAMA_CHIPS = [
  { label: "Docker host :11434", url: "http://host.docker.internal:11434" },
  { label: "Localhost :11434", url: "http://127.0.0.1:11434" },
  { label: "Ollama Cloud", url: "https://ollama.com" },
] as const;

function guessProviderType(baseUrl: string | undefined): ProviderType {
  if (!baseUrl) return "ollama";
  const lower = baseUrl.toLowerCase();
  if (lower.includes("anthropic")) return "anthropic";
  if (lower.includes("11434") || lower.includes("ollama")) return "ollama";
  if (lower.includes("127.0.0.1") || lower.includes("localhost") || lower.includes("host.docker.internal")) {
    return "local-openai";
  }
  return "openai";
}

function presetFor(type: ProviderType): ProviderPreset {
  return PROVIDER_PRESETS.find((p) => p.type === type) ?? PROVIDER_PRESETS[0];
}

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
  const initialType = guessProviderType(upstream?.base_url);
  const [providerType, setProviderType] = useState<ProviderType>(initialType);
  const [name, setName] = useState(upstream?.name ?? "");
  const [id, setId] = useState(upstream?.id ?? "");
  const [idTouched, setIdTouched] = useState(false);
  const [urlTouched, setUrlTouched] = useState(editing);
  const [baseUrl, setBaseUrl] = useState(upstream?.base_url ?? "");
  const [apiKey, setApiKey] = useState("");
  const [clearApiKey, setClearApiKey] = useState(false);
  const [maxConcurrent, setMaxConcurrent] = useState(String(upstream?.max_concurrent ?? 0));
  const [maxQueue, setMaxQueue] = useState(String(upstream?.max_queue ?? 32));
  const [queueTimeout, setQueueTimeout] = useState(String(upstream?.queue_timeout_s ?? 60));
  const [enabled, setEnabled] = useState(upstream?.enabled ?? true);
  const [routePattern, setRoutePattern] = useState("");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestUpstreamResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const preset = presetFor(providerType);

  const onTypeChange = (nextType: ProviderType) => {
    setProviderType(nextType);
    setTestResult(null);
    const nextPreset = presetFor(nextType);
    if (!editing) {
      if (!urlTouched || baseUrl.trim() === "" || PROVIDER_PRESETS.some((p) => p.defaultUrl === baseUrl.trim())) {
        setBaseUrl(nextPreset.defaultUrl);
      }
      if (name.trim() === "" || PROVIDER_PRESETS.some((p) => p.defaultName === name.trim())) {
        setName(nextPreset.defaultName);
        if (!idTouched) setId(nextPreset.defaultId);
      }
    }
  };

  const onName = (value: string) => {
    setName(value);
    if (!editing && !idTouched) setId(slugify(value));
  };

  const runTest = async () => {
    const trimmedUrl = baseUrl.trim();
    if (trimmedUrl === "") {
      setError("Enter a Base URL before testing the connection.");
      return;
    }
    setTesting(true);
    setError(null);
    setTestResult(null);
    try {
      const result = await testUpstreamConnection({
        base_url: trimmedUrl,
        type: providerType,
        upstream_id: editing ? upstream.id : undefined,
        api_key: apiKey.trim() !== "" ? apiKey.trim() : undefined,
      });
      setTestResult(result);
    } catch (err) {
      setTestResult({
        ok: false,
        status: null,
        latency_ms: 0,
        models: [],
        message: errorMessage(err),
      });
    } finally {
      setTesting(false);
    }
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
      let savedId: string;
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
        const created = await createUpstream(body);
        savedId = created.id;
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
        const updated = await updateUpstream(upstream.id, body);
        savedId = updated.id;
      }
      if (!editing && routePattern.trim() !== "") {
        await createModelRoute({
          pattern: routePattern.trim(),
          upstream_id: savedId,
          enabled: true,
        });
      }
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  const quickPatterns = [preset.defaultRoutePattern, "*"].filter((p, idx, arr) => p !== "" && arr.indexOf(p) === idx);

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
          <Label htmlFor="upstream-type">Provider type</Label>
          <select
            id="upstream-type"
            className={SELECT_CLASS}
            value={providerType}
            disabled={busy}
            onChange={(e) => onTypeChange(e.target.value as ProviderType)}
          >
            {PROVIDER_PRESETS.map((p) => (
              <option key={p.type} value={p.type}>
                {p.label}
              </option>
            ))}
          </select>
          <p className="text-xs text-muted-foreground">{preset.hint}</p>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="upstream-name">Name</Label>
          <Input
            id="upstream-name"
            value={name}
            disabled={busy}
            onChange={(e) => onName(e.target.value)}
            placeholder={preset.defaultName}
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
            placeholder={preset.defaultId}
            autoComplete="off"
            spellCheck={false}
          />
          <p className="text-xs text-muted-foreground">
            a-z, 0-9 or -, up to 40 characters.{editing ? " It cannot be changed." : ""}
          </p>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="upstream-base-url">Base URL</Label>
          <div className="flex gap-2">
            <Input
              id="upstream-base-url"
              value={baseUrl}
              disabled={busy}
              onChange={(e) => {
                setUrlTouched(true);
                setBaseUrl(e.target.value);
                setTestResult(null);
              }}
              placeholder={preset.defaultUrl}
              autoComplete="off"
              spellCheck={false}
            />
            <Button type="button" variant="outline" className="shrink-0" disabled={busy || testing} onClick={() => void runTest()}>
              {testing ? "Testing…" : "Test connection"}
            </Button>
          </div>
          {providerType === "ollama" && (
            <div className="flex flex-wrap gap-1.5">
              {OLLAMA_CHIPS.map((chip) => (
                <button
                  key={chip.url}
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setUrlTouched(true);
                    setBaseUrl(chip.url);
                    setTestResult(null);
                  }}
                  className="rounded-md border border-border bg-card px-2 py-0.5 text-xs text-text-2 hover:bg-accent hover:text-foreground"
                >
                  {chip.label}
                </button>
              ))}
            </div>
          )}
          {testResult !== null && (
            <div
              role={testResult.ok ? "status" : "alert"}
              className={`rounded-md border px-3 py-2 text-xs ${
                testResult.ok
                  ? "border-mint/40 bg-mint/10 text-foreground"
                  : "border-destructive/40 bg-destructive/10 text-destructive"
              }`}
            >
              <p>{testResult.message}</p>
              {testResult.ok && testResult.models.length > 0 && !editing && (
                <div className="mt-2 grid gap-1.5">
                  <Label htmlFor="upstream-discovered-model" className="text-xs text-text-2">
                    Pick a discovered model for the initial route:
                  </Label>
                  <select
                    id="upstream-discovered-model"
                    className={SELECT_CLASS}
                    value={routePattern}
                    disabled={busy}
                    onChange={(e) => setRoutePattern(e.target.value)}
                  >
                    <option value="">No initial route</option>
                    {testResult.models.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {testResult.ok && testResult.models.length > 0 && editing && (
                <p className="mt-1 text-text-2">
                  Models: <span className="font-mono">{testResult.models.slice(0, 8).join(", ")}</span>
                  {testResult.models.length > 8 ? ` (+${testResult.models.length - 8} more)` : ""}
                </p>
              )}
            </div>
          )}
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
        {!editing && (
          <div className="grid gap-2">
            <Label htmlFor="upstream-route-pattern">Create model route (optional)</Label>
            <Input
              id="upstream-route-pattern"
              value={routePattern}
              disabled={busy}
              onChange={(e) => setRoutePattern(e.target.value)}
              placeholder={preset.defaultRoutePattern || "e.g. llama* or *"}
              autoComplete="off"
              spellCheck={false}
            />
            {quickPatterns.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-text-3">
                <span>Quick fill:</span>
                {quickPatterns.map((p) => (
                  <button
                    key={p}
                    type="button"
                    disabled={busy}
                    onClick={() => setRoutePattern(p)}
                    className="rounded-md border border-border bg-card px-2 py-0.5 font-mono text-xs text-text-2 hover:bg-accent hover:text-foreground"
                  >
                    {p}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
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
