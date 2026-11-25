import { useEffect, useState, type KeyboardEvent } from "react";
import { Plus, Trash2, X } from "lucide-react";
import {
  addClient,
  buildBody,
  clientError,
  CLIENT_HINT,
  draftFromSet,
  EMPTY_DRAFT,
  isDefault,
  isDirty,
  nameError,
  NAME_HINT,
  setNameOf,
  suggestions,
  type Draft,
} from "@/components/rule-sets/rule-set-model";
import { READ_ONLY_TIP, useCanWrite } from "@/components/auth/auth-context";
import { sortRules, filterRules } from "@/components/rules/rule-inbox";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  createRuleSet,
  updateRuleSet,
  type KnownClient,
  type RuleSet,
  type RuleSetSaved,
} from "@/lib/api-rule-sets";
import type { Rule } from "@/lib/types";
import { errorMessage } from "@/lib/utils";
import { localTime, relativeTime } from "@/lib/time";

const KIND_TEXT = { builtin: "built-in", regex: "regex", keyword: "keyword" } as const;

interface RuleSetEditorProps {
  // The saved set, or null for a new one.
  set: RuleSet | null;
  rules: Rule[];
  sets: RuleSet[];
  known: KnownClient[];
  // The page's notice after a save or delete; shown under the header row.
  notice: string | null;
  onDirtyChange: (dirty: boolean) => void;
  onSaved: (saved: RuleSetSaved) => void;
  onRequestDelete: (set: RuleSet) => void;
}

// The editor. The rules column starts with a header row (name, unsaved indicator, Delete, Save) that stays at the
// top while the column scrolls; the clients column sits beside it from xl. The draft lives here; the page reads the
// dirty flag through onDirtyChange.
export function RuleSetEditor({
  set,
  rules,
  sets,
  known,
  notice,
  onDirtyChange,
  onSaved,
  onRequestDelete,
}: RuleSetEditorProps) {
  const [draft, setDraft] = useState<Draft>(() => (set === null ? EMPTY_DRAFT : draftFromSet(set)));
  const [query, setQuery] = useState("");
  const [clientInput, setClientInput] = useState("");
  const [clientNote, setClientNote] = useState<string | null>(null);
  const canWrite = useCanWrite();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const isDefaultSet = set !== null && isDefault(set);
  // A default row missing from the database cannot be addressed by id, so it is shown but not changed.
  const readOnly = set !== null && set.id === null;
  const dirty = isDirty(draft, set);
  const sortedRules = sortRules(rules);
  const shown = filterRules(sortedRules, "all", query);
  const nameProblem = set !== null && isDefaultSet ? null : nameError(draft.name);
  const sameSetId = set?.id ?? null;
  const pendingClient = clientInput.trim() !== "";
  // A non-empty add field counts as a change: Save adds the client first (or shows why it cannot).
  const canSave = !readOnly && !saving && nameProblem === null && (dirty || pendingClient);
  const saveReason = canSave || readOnly || saving ? undefined : (nameProblem ?? "No changes to save");

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  const toggleRule = (id: number, checked: boolean) => {
    setDraft((d) => ({
      ...d,
      ruleIds: checked ? [...new Set([...d.ruleIds, id])] : d.ruleIds.filter((r) => r !== id),
    }));
  };

  // Select all / none act on the rules shown (the whole list when no search is active).
  const selectShown = (on: boolean) => {
    const ids = shown.map((r) => r.id);
    setDraft((d) => ({
      ...d,
      ruleIds: on
        ? [...new Set([...d.ruleIds, ...ids])]
        : d.ruleIds.filter((r) => !ids.includes(r)),
    }));
  };

  const addClientFromInput = () => {
    const name = clientInput.trim();
    if (name === "") return;
    const problem = clientError(name);
    if (problem !== null) {
      setClientNote(problem);
      return;
    }
    setDraft((d) => ({ ...d, clients: addClient(d.clients, name) }));
    setClientInput("");
    setClientNote(null);
  };

  const onClientKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      addClientFromInput();
    }
  };

  // Ctrl+S (Cmd+S on macOS) while the focus is in the editor saves, as the Save button does.
  const onEditorKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (canSave) void save();
    }
  };

  const removeClient = (client: string) => {
    setDraft((d) => ({ ...d, clients: d.clients.filter((c) => c !== client) }));
  };

  // Clients that are on another set now: saving moves them here.
  const moving = draft.clients
    .map((name) => known.find((k) => k.name === name))
    .filter((k): k is KnownClient => k !== undefined && k.rule_set_id !== null && k.rule_set_id !== sameSetId)
    .map((k) => ({ client: k.name, from: setNameOf(k, sets) }));

  const save = async () => {
    // A set without an id is read-only here, so Save is not offered for it.
    if (set !== null && set.id === null) return;
    // A valid name still in the add field is added first; an invalid one blocks the save with its message.
    let next = draft;
    const pending = clientInput.trim();
    if (pending !== "") {
      const problem = clientError(pending);
      if (problem !== null) {
        setClientNote(problem);
        return;
      }
      next = { ...draft, clients: addClient(draft.clients, pending) };
      setDraft(next);
      setClientInput("");
      setClientNote(null);
    }
    setSaving(true);
    setSaveError(null);
    try {
      const body = buildBody(next, set);
      const saved = set === null ? await createRuleSet(body) : await updateRuleSet(set.id as number, body);
      onSaved(saved);
    } catch (err) {
      setSaveError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const noRules = !isDefaultSet && draft.ruleIds.length === 0;

  // Below xl the columns stack and the page scrolls. From xl the rules column (header, notices, rules) and the
  // clients column sit side by side; each scrolls inside the viewport, and the header stays at the top of the rules.
  return (
    <div
      data-testid="rule-set-columns"
      onKeyDown={onEditorKey}
      className="grid min-w-0 gap-5 xl:min-h-0 xl:flex-1 xl:grid-cols-[minmax(0,1fr)_minmax(0,320px)] xl:grid-rows-[minmax(0,1fr)] xl:gap-x-6"
    >
      <div className="grid min-w-0 content-start gap-4 xl:min-h-0 xl:overflow-y-auto xl:pr-1">
        <header className="sticky top-0 z-10 grid min-w-0 gap-2 border-b border-border bg-popover pb-3">
          <div className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2">
            <div className="grid min-w-[12rem] flex-1 gap-1">
              <Label htmlFor="rule-set-name">Name</Label>
              <Input
                id="rule-set-name"
                value={draft.name}
                disabled={isDefaultSet || readOnly}
                placeholder="For example: Support"
                aria-invalid={nameProblem !== null}
                onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
              />
              {isDefaultSet ? (
                <p className="text-xs text-muted-foreground">
                  The default set contains every rule and cannot be renamed. Clients without an assignment use it.
                </p>
              ) : (
                nameProblem !== null &&
                draft.name !== "" && <p className="text-xs text-destructive">{nameProblem}</p>
              )}
              {!isDefaultSet && draft.name === "" && <p className="text-xs text-muted-foreground">{NAME_HINT}</p>}
            </div>

            <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 self-start pt-6">
              <p role="status" className="text-sm text-muted-foreground">
                {dirty ? "Unsaved changes" : "All changes saved"}
              </p>
              {set !== null && !isDefaultSet && !readOnly && (
                <Button
                  variant="outline"
                  className="border-destructive/50 text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => onRequestDelete(set)}
                  disabled={saving || !canWrite}
                  title={canWrite ? undefined : READ_ONLY_TIP}
                >
                  <Trash2 />
                  Delete
                </Button>
              )}
              {!readOnly && (
                <Button
                  onClick={() => void save()}
                  disabled={!canSave || !canWrite}
                  title={canWrite ? saveReason : READ_ONLY_TIP}
                >
                  {saving ? "Saving…" : "Save"}
                </Button>
              )}
            </div>
          </div>
        </header>

        {notice !== null && (
          <p role="status" className="rounded-md border border-border bg-background px-3 py-2 text-sm">
            {notice}
          </p>
        )}
        {saveError !== null && (
          <p role="alert" className="text-sm text-destructive">
            Could not save: {saveError}
          </p>
        )}
        {readOnly && (
          <p role="status" className="rounded-md border border-border bg-background px-3 py-2 text-sm">
            The database has no default row (the proxy has not run since rule sets were added). This set cannot be
            changed here. Clients without an assignment use default.
          </p>
        )}
        {noRules && (
          <p role="status" className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
            No rules are selected: clients on this set are not cleaned at all.
          </p>
        )}

        <section aria-label="Rules in this set" className="grid min-w-0 gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Rules</h3>
            {isDefaultSet ? (
              <p className="text-xs text-muted-foreground">Contains every rule.</p>
            ) : (
              <p className="text-xs text-muted-foreground">
                {draft.ruleIds.length} of {rules.length} selected
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="search"
              aria-label="Search rules in this set"
              placeholder="Search name, label or pattern"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="min-w-[10rem] flex-1"
            />
            {!isDefaultSet && !readOnly && (
              <>
                <Button size="sm" variant="outline" onClick={() => selectShown(true)} disabled={shown.length === 0}>
                  Select all
                </Button>
                <Button size="sm" variant="outline" onClick={() => selectShown(false)} disabled={shown.length === 0}>
                  Select none
                </Button>
              </>
            )}
          </div>

          {shown.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
              No rules match this search.
            </p>
          ) : (
            // The wrapper is the container: the list goes to two columns when it is 40 rem (640 px) or wider.
            <div className="@container min-w-0 rounded-lg border border-border bg-card">
              <div role="group" aria-label="Rules" className="grid content-start gap-0.5 p-1 @min-[40rem]:grid-cols-2">
                {shown.map((rule) => {
                  const checked = isDefaultSet || draft.ruleIds.includes(rule.id);
                  return (
                    <label
                      key={rule.id}
                      className={
                        "flex min-w-0 cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-accent " +
                        (rule.enabled ? "" : "opacity-60")
                      }
                    >
                      <input
                        type="checkbox"
                        aria-label={`Include ${rule.name}`}
                        checked={checked}
                        disabled={isDefaultSet || readOnly}
                        onChange={(e) => toggleRule(rule.id, e.target.checked)}
                        className="size-4 shrink-0 accent-primary"
                      />
                      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="min-w-0 truncate text-sm font-medium">{rule.name}</span>
                        <code className="min-w-0 max-w-full truncate font-mono text-xs text-muted-foreground">
                          {rule.label}
                        </code>
                        <Badge className="shrink-0" variant={rule.kind === "builtin" ? "outline" : "violet"}>
                          {KIND_TEXT[rule.kind]}
                        </Badge>
                        {!rule.enabled && (
                          <span className="text-xs text-muted-foreground">disabled: not used until enabled on Rules</span>
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      </div>

      <div className="grid min-w-0 content-start gap-5 xl:min-h-0 xl:overflow-y-auto xl:border-l xl:border-border xl:pl-6">
        <section aria-label="Clients in this set" className="grid min-w-0 gap-2">
          <h3 className="text-sm font-semibold">Clients</h3>
          {draft.clients.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No client is assigned. Clients without an assignment use default.
            </p>
          ) : (
            <ul aria-label="Assigned clients" className="flex min-w-0 flex-wrap gap-1.5">
              {draft.clients.map((client) => (
                <li
                  key={client}
                  className="flex min-w-0 max-w-full items-center gap-1 rounded-full border border-border bg-background py-0.5 pl-3 pr-1 text-sm"
                >
                  <span className="min-w-0 break-all font-mono text-xs">{client}</span>
                  {!readOnly && (
                    <button
                      type="button"
                      aria-label={`Remove ${client}`}
                      title={`Remove ${client}`}
                      onClick={() => removeClient(client)}
                      className="shrink-0 rounded-full p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      <X className="size-3.5" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {!readOnly && (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Input
                list="known-clients"
                aria-label="Add client"
                placeholder="Client name, for example agentdesk"
                value={clientInput}
                onChange={(e) => {
                  setClientInput(e.target.value);
                  setClientNote(null);
                }}
                onKeyDown={onClientKey}
                className="min-w-[10rem] flex-1"
              />
              <datalist id="known-clients">
                {suggestions(known, draft.clients).map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
              <Button size="sm" variant="outline" onClick={addClientFromInput} disabled={!pendingClient}>
                <Plus />
                Add client
              </Button>
            </div>
          )}
          {clientNote !== null && <p className="text-xs text-destructive">{clientNote}</p>}
          {!readOnly && clientNote === null && <p className="text-xs text-muted-foreground">{CLIENT_HINT}</p>}
          {moving.map((m) => (
            <p key={m.client} role="status" className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
              {m.client} is on {m.from}. Saving moves it to {draft.name.trim() || "this set"}.
            </p>
          ))}

          <h4 className="pt-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Known clients</h4>
          {known.length === 0 ? (
            <p className="text-xs text-muted-foreground">No client has been seen yet.</p>
          ) : (
            <table className="w-full text-sm">
              <caption className="sr-only">Known clients and the set each one is on</caption>
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="py-1 font-medium">Client</th>
                  <th scope="col" className="py-1 font-medium">Set</th>
                  <th scope="col" className="py-1 font-medium">Last seen</th>
                </tr>
              </thead>
              <tbody>
                {known.map((client) => (
                  <tr key={client.name} className="border-t border-border">
                    <td className="min-w-0 break-all py-1.5 pr-2 font-mono text-xs">{client.name}</td>
                    <td className="break-words py-1.5 pr-2">{setNameOf(client, sets)}</td>
                    <td className="py-1.5 text-xs text-muted-foreground">
                      {client.last_seen === null ? (
                        "never seen"
                      ) : (
                        <span title={localTime(client.last_seen)}>{relativeTime(client.last_seen)}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </div>
  );
}
