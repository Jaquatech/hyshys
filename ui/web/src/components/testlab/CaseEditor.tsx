import { useEffect, useRef, useState } from "react";
import { Check, Eye, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { RelayRoute } from "@/lib/api-relay";
import { previewTestlab, type TestlabPreview } from "@/lib/api-testlab";
import { cn, errorMessage } from "@/lib/utils";
import {
  buildInput,
  FALLBACK_GENERATORS,
  KEEP,
  parseMessage,
  rowPaths,
  suggestRow,
  leafPaths,
  withRows,
  type Draft,
} from "./testlab-model";

const SELECT_CLASS =
  "h-9 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

interface CaseEditorProps {
  draft: Draft;
  onChange: (next: Draft) => void;
  routes: RelayRoute[];
  generators: string[]; // names from the proxy; empty uses the built-in list
  canWrite: boolean;
  dirty: boolean;
  saving: boolean;
  saveError: string | null;
  onSave: () => void;
}

export function CaseEditor({ draft, onChange, routes, generators, canWrite, dirty, saving, saveError, onSave }: CaseEditorProps) {
  const [preview, setPreview] = useState<TestlabPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [suggestedRows, setSuggestedRows] = useState<Record<string, "updated" | "matched">>({});
  const [allSuggested, setAllSuggested] = useState(false);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) clearTimeout(resetTimerRef.current);
    };
  }, []);

  const scheduleReset = () => {
    if (resetTimerRef.current !== null) clearTimeout(resetTimerRef.current);
    resetTimerRef.current = setTimeout(() => {
      setSuggestedRows({});
      setAllSuggested(false);
      resetTimerRef.current = null;
    }, 2000);
  };

  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  const names = [KEEP, ...(generators.length > 0 ? generators : FALLBACK_GENERATORS).filter((g) => g !== KEEP)];
  const parsed = parseMessage(draft.messageText);
  const paths = rowPaths(draft);
  const leaves = parsed.ok ? leafPaths(parsed.value) : [];

  const onMessage = (text: string) => {
    const p = parseMessage(text);
    if (!p.ok) {
      set({ messageText: text });
      return;
    }
    // Fields that left the example drop their row; new fields get a generator suggested from their name.
    const now = new Set(leafPaths(p.value).map((l) => l.path));
    const gone = new Set(leaves.map((l) => l.path).filter((path) => !now.has(path)));
    const kept = Object.fromEntries(Object.entries(draft.rows).filter(([path]) => !gone.has(path)));
    set({ messageText: text, rows: withRows(kept, p.value, true) });
  };

  const suggest = (path: string) => {
    const leaf = leaves.find((l) => l.path === path);
    if (leaf === undefined) return;
    const current = draft.rows[path] ?? { type: KEEP, params: "" };
    const next = suggestRow(leaf);
    set({ rows: { ...draft.rows, [path]: next } });
    const unchanged = current.type === next.type && current.params === next.params;
    setSuggestedRows((prev) => ({
      ...prev,
      [path]: unchanged ? "matched" : "updated",
    }));
    scheduleReset();
  };

  const suggestAll = () => {
    if (leaves.length === 0) return;
    const nextRows = { ...draft.rows };
    const nextState: Record<string, "updated" | "matched"> = {};
    for (const leaf of leaves) {
      const current = draft.rows[leaf.path] ?? { type: KEEP, params: "" };
      const next = suggestRow(leaf);
      nextRows[leaf.path] = next;
      const unchanged = current.type === next.type && current.params === next.params;
      nextState[leaf.path] = unchanged ? "matched" : "updated";
    }
    set({ rows: nextRows });
    setSuggestedRows(nextState);
    setAllSuggested(true);
    scheduleReset();
  };

  const clearRowFeedback = (path: string) => {
    setSuggestedRows((prev) => {
      if (!(path in prev)) return prev;
      const copy = { ...prev };
      delete copy[path];
      return copy;
    });
  };

  const runPreview = async () => {
    setPreviewError(null);
    const built = buildInput(draft, true);
    if (!built.ok) {
      setPreview(null);
      setPreviewError(built.error);
      return;
    }
    setPreviewBusy(true);
    try {
      setPreview(await previewTestlab(built.input));
    } catch (err) {
      setPreview(null);
      setPreviewError(errorMessage(err));
    } finally {
      setPreviewBusy(false);
    }
  };

  const route = routes.find((r) => r.id === draft.route_id);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{draft.id === null ? "New case" : "Case"}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <fieldset disabled={!canWrite} className="grid min-w-0 gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="tl-name">Name</Label>
              <Input id="tl-name" value={draft.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="tl-route">Relay route</Label>
              <select
                id="tl-route"
                className={SELECT_CLASS}
                value={draft.route_id}
                onChange={(e) => set({ route_id: e.target.value })}
              >
                {draft.route_id === "" && <option value="">Pick a route…</option>}
                {draft.route_id !== "" && route === undefined && <option value={draft.route_id}>{draft.route_id} (missing)</option>}
                {routes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.id})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="tl-message">Example message (JSON)</Label>
            <Textarea
              id="tl-message"
              rows={10}
              spellCheck={false}
              value={draft.messageText}
              onChange={(e) => onMessage(e.target.value)}
              aria-invalid={!parsed.ok}
            />
            {!parsed.ok && (
              <p role="alert" className="text-sm text-destructive">
                {parsed.error}
              </p>
            )}
          </div>

          <div className="grid gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label>Fields and generators</Label>
              {leaves.length > 0 && canWrite && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className={cn(
                    "min-w-[6.5rem] justify-center",
                    allSuggested && "border border-safe/40 bg-safe/15 text-safe hover:bg-safe/25 hover:text-safe",
                  )}
                  onClick={suggestAll}
                >
                  {allSuggested ? (
                    <>
                      <Check className="size-3.5" aria-hidden />
                      Suggested
                    </>
                  ) : (
                    "Suggest all"
                  )}
                </Button>
              )}
            </div>
            {paths.length === 0 ? (
              <p className="text-sm text-muted-foreground">The example has no text, number or true/false values yet.</p>
            ) : (
              <ul className="grid gap-2" aria-label="Fields">
                {paths.map((path) => {
                  const row = draft.rows[path] ?? { type: KEEP, params: "" };
                  const suggestState = suggestedRows[path];
                  return (
                    <li key={path} className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_11rem_minmax(0,1fr)_6.5rem]">
                      <code className="truncate text-sm" title={path}>
                        {path}
                      </code>
                      <select
                        aria-label={`Generator for ${path}`}
                        className={SELECT_CLASS}
                        value={row.type}
                        onChange={(e) => {
                          set({ rows: { ...draft.rows, [path]: { ...row, type: e.target.value } } });
                          clearRowFeedback(path);
                        }}
                      >
                        {!names.includes(row.type) && <option value={row.type}>{row.type}</option>}
                        {names.map((n) => (
                          <option key={n} value={n}>
                            {n === KEEP ? "keep as it is" : n}
                          </option>
                        ))}
                      </select>
                      <Input
                        aria-label={`Parameters for ${path}`}
                        placeholder='Parameters, e.g. {"min": 1}'
                        className="font-mono"
                        value={row.params}
                        onChange={(e) => {
                          set({ rows: { ...draft.rows, [path]: { ...row, params: e.target.value } } });
                          clearRowFeedback(path);
                        }}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className={cn(
                          "w-full justify-center",
                          suggestState && "border border-safe/40 bg-safe/15 text-safe hover:bg-safe/25 hover:text-safe",
                        )}
                        aria-label={`Suggest a generator for ${path}`}
                        onClick={() => suggest(path)}
                      >
                        {suggestState ? (
                          <>
                            <Check className="size-3.5" aria-hidden />
                            {suggestState === "updated" ? "Applied" : "Matched"}
                          </>
                        ) : (
                          "Suggest"
                        )}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-4">
            <div className="grid gap-1.5">
              <Label htmlFor="tl-idfield">Message id field</Label>
              <Input
                id="tl-idfield"
                placeholder="optional, e.g. trace_id"
                value={draft.id_field}
                onChange={(e) => set({ id_field: e.target.value })}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="tl-rate">Messages per minute</Label>
              <Input id="tl-rate" inputMode="numeric" value={draft.per_minute} onChange={(e) => set({ per_minute: e.target.value })} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="tl-total">Total</Label>
              <Input id="tl-total" inputMode="numeric" value={draft.total} onChange={(e) => set({ total: e.target.value })} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="tl-seed">Seed</Label>
              <Input id="tl-seed" inputMode="numeric" value={draft.seed} onChange={(e) => set({ seed: e.target.value })} />
            </div>
          </div>
        </fieldset>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" onClick={() => void runPreview()} disabled={previewBusy}>
            <Eye className="size-4" aria-hidden />
            Preview one message
          </Button>
          {canWrite && (
            <Button type="button" onClick={onSave} disabled={saving || !dirty}>
              <Save className="size-4" aria-hidden />
              {saving ? "Saving…" : "Save"}
            </Button>
          )}
          {canWrite && dirty && <span className="text-xs text-muted-foreground">Unsaved changes</span>}
        </div>

        {saveError !== null && (
          <p role="alert" className="text-sm text-destructive">
            {saveError}
          </p>
        )}
        {previewError !== null && (
          <p role="alert" className="text-sm text-destructive">
            {previewError}
          </p>
        )}
        {preview !== null && <PreviewView preview={preview} />}
      </CardContent>
    </Card>
  );
}

function PreviewView({ preview }: { preview: TestlabPreview }) {
  return (
    <div className="grid gap-2" aria-label="Preview">
      <pre className="max-h-64 overflow-auto rounded-md border border-input bg-background p-3 text-xs">
        {JSON.stringify(preview.message, null, 2)}
      </pre>
      {preview.values.length > 0 && (
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="text-muted-foreground">
              <th className="py-1 pr-3 font-medium">Field</th>
              <th className="py-1 pr-3 font-medium">Generator</th>
              <th className="py-1 font-medium">Value</th>
            </tr>
          </thead>
          <tbody>
            {preview.values.map((v, i) => (
              <tr key={`${v.field}-${i}`}>
                <td className="py-0.5 pr-3 font-mono">{v.field}</td>
                <td className="py-0.5 pr-3">{v.generator}</td>
                <td className="py-0.5 font-mono">{v.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
