import { useCallback, useEffect, useState } from "react";
import { Copy, Plus, Trash2 } from "lucide-react";
import { useCanWrite } from "@/components/auth/auth-context";
import { ConfirmDialog } from "@/components/rules/ConfirmDialog";
import { CaseEditor } from "@/components/testlab/CaseEditor";
import { RunPanel } from "@/components/testlab/RunPanel";
import {
  blankDraft,
  buildInput,
  draftFromCase,
  draftFromTemplate,
  freeName,
  isDirty,
  TEMPLATES,
  type Draft,
  type Template,
} from "@/components/testlab/testlab-model";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { ApiError } from "@/lib/api";
import { listRelayRoutes, type RelayRoute } from "@/lib/api-relay";
import {
  createTestlabCase,
  deleteTestlabCase,
  getTestlabStatus,
  listTestlabCases,
  listTestlabGenerators,
  updateTestlabCase,
  type TestlabCase,
  type TestlabStatus,
} from "@/lib/api-testlab";
import { usePoll } from "@/lib/use-poll";
import { cn, errorMessage } from "@/lib/utils";

// Test lab (ui/src/routes/testlab.ts, docs/TESTLAB.md): saved cases on the left, the selected case on the right.
// The proxy runs one job at a time; the status is polled every second.
export function TestLabPage() {
  const canWrite = useCanWrite();
  const [cases, setCases] = useState<TestlabCase[] | null>(null);
  const [routes, setRoutes] = useState<RelayRoute[]>([]);
  const [generators, setGenerators] = useState<string[]>([]);
  const [loadError, setLoadError] = useState<{ message: string; unreachable: boolean } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [pending, setPending] = useState<(() => void) | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TestlabCase | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [status, setStatus] = useState<TestlabStatus | undefined>(undefined);

  const poll = usePoll(getTestlabStatus, 1000);
  useEffect(() => {
    if (poll.data !== undefined) setStatus(poll.data);
  }, [poll.data]);

  const load = useCallback(async () => {
    try {
      const list = await listTestlabCases();
      setCases(list);
      setLoadError(null);
      return list;
    } catch (err) {
      setLoadError({ message: errorMessage(err), unreachable: !(err instanceof ApiError) || err.status === 502 });
      return null;
    }
  }, []);

  useEffect(() => {
    void load();
    // Routes and generator names only feed the editor; a failed load leaves the lists short.
    listRelayRoutes().then(setRoutes).catch(() => setRoutes([]));
    listTestlabGenerators().then((g) => setGenerators(g.map((x) => x.name))).catch(() => setGenerators([]));
  }, [load]);

  const saved = draft?.id == null ? undefined : cases?.find((c) => c.id === draft.id);
  const dirty = draft !== null && isDirty(draft, saved);
  const routeIds = routes.map((r) => r.id);
  const taken = (cases ?? []).map((c) => c.name);

  // Run an action that replaces the editor, after asking when there are unsaved changes.
  const guard = (action: () => void) => {
    setMenuOpen(false);
    if (draft !== null && dirty && canWrite) setPending(() => action);
    else action();
  };

  const open = (d: Draft) => {
    setSaveError(null);
    setDraft(d);
  };

  const startTemplate = (t: Template) => guard(() => open(draftFromTemplate(t, routeIds, taken)));

  const save = async () => {
    if (draft === null) return;
    const built = buildInput(draft);
    if (!built.ok) {
      setSaveError(built.error);
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const result =
        draft.id === null ? await createTestlabCase(built.input) : await updateTestlabCase(draft.id, built.input);
      await load();
      setDraft(draftFromCase(result));
    } catch (err) {
      setSaveError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const duplicate = async (c: TestlabCase) => {
    setSaveError(null);
    try {
      const copy = await createTestlabCase({
        name: freeName(`${c.name} (copy)`, taken),
        route_id: c.route_id,
        message: c.message,
        fields: c.fields,
        id_field: c.id_field,
        per_minute: c.per_minute,
        total: c.total,
        seed: c.seed,
      });
      await load();
      setDraft(draftFromCase(copy));
    } catch (err) {
      setSaveError(errorMessage(err));
    }
  };

  const confirmDelete = async () => {
    if (deleteTarget === null) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await deleteTestlabCase(deleteTarget.id);
      if (draft?.id === deleteTarget.id) setDraft(null);
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setDeleteError(errorMessage(err));
    } finally {
      setDeleteBusy(false);
    }
  };

  const newButton = canWrite ? (
    <div className="relative">
      <Button onClick={() => setMenuOpen((v) => !v)} aria-expanded={menuOpen} aria-haspopup="true">
        <Plus className="size-4" aria-hidden />
        New case
      </Button>
      {menuOpen && (
        <div
          role="group"
          aria-label="Starting templates"
          className="absolute right-0 z-20 mt-2 grid w-72 gap-1 rounded-md border border-input bg-popover p-2 shadow-lg"
        >
          {TEMPLATES.map((t) => (
            <button
              key={t.key}
              type="button"
              className="rounded-md px-3 py-2 text-left text-sm hover:bg-accent"
              onClick={() => startTemplate(t)}
            >
              <span className="block font-medium">{t.label}</span>
              <span className="block text-xs text-muted-foreground">{t.note}</span>
            </button>
          ))}
          <button
            type="button"
            className="rounded-md px-3 py-2 text-left text-sm hover:bg-accent"
            onClick={() => guard(() => open(blankDraft(routeIds, taken)))}
          >
            <span className="block font-medium">Blank</span>
            <span className="block text-xs text-muted-foreground">Start from a small example.</span>
          </button>
        </div>
      )}
    </div>
  ) : undefined;

  return (
    <div className="grid gap-4">
      <PageHeader
        title="Test lab"
        purpose="Send made-up messages to a relay route at a steady pace and keep the list of what was sent, to check what the route cleans."
        actions={newButton}
      />

      {loadError !== null && (
        <p role="alert" className="text-sm text-destructive">
          {loadError.unreachable
            ? "API unreachable: the admin API did not answer."
            : `Could not load test cases: ${loadError.message}`}
        </p>
      )}
      {cases === null && loadError === null && <p className="text-sm text-muted-foreground">Loading cases…</p>}

      {cases !== null && (
        <div className="grid items-start gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
          <Card className="min-w-0 overflow-hidden">
            <CardContent className="grid min-w-0 gap-1 p-2">
              {cases.length === 0 && (
                <p className="p-3 text-sm text-muted-foreground">
                  No saved cases yet.{canWrite ? " Use New case and pick a template." : ""}
                </p>
              )}
              <ul aria-label="Saved cases" className="grid min-w-0 gap-1">
                {cases.map((c) => {
                  const selected = draft?.id === c.id;
                  return (
                    <li
                      key={c.id}
                      className={cn("flex min-w-0 items-center gap-1 rounded-md", selected && "bg-accent")}
                    >
                      <button
                        type="button"
                        className="min-w-0 flex-1 rounded-md px-3 py-2 text-left text-sm hover:bg-accent"
                        aria-current={selected ? "true" : undefined}
                        onClick={() => guard(() => open(draftFromCase(c)))}
                      >
                        <span className="block truncate font-medium">{c.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {c.route_id} · {c.total} messages
                        </span>
                      </button>
                      {canWrite && (
                        <>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-8 shrink-0"
                            aria-label={`Duplicate ${c.name}`}
                            title="Duplicate"
                            onClick={() => void duplicate(c)}
                          >
                            <Copy className="size-4" aria-hidden />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-8 shrink-0"
                            aria-label={`Delete ${c.name}`}
                            title="Delete"
                            onClick={() => {
                              setDeleteError(null);
                              setDeleteTarget(c);
                            }}
                          >
                            <Trash2 className="size-4" aria-hidden />
                          </Button>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </CardContent>
          </Card>

          <div className="grid min-w-0 gap-4">
            {draft === null ? (
              <Card>
                <CardContent className="pt-6 text-sm text-muted-foreground">
                  Select a case, or start a new one from a template.
                </CardContent>
              </Card>
            ) : (
              <>
                <CaseEditor
                  draft={draft}
                  onChange={setDraft}
                  routes={routes}
                  generators={generators}
                  canWrite={canWrite}
                  dirty={dirty}
                  saving={saving}
                  saveError={saveError}
                  onSave={() => void save()}
                />
                <RunPanel
                  key={draft.route_id}
                  caseId={draft.id}
                  caseName={saved?.name ?? draft.name}
                  routeId={draft.route_id}
                  route={routes.find((r) => r.id === draft.route_id)}
                  dirty={dirty}
                  canWrite={canWrite}
                  status={status}
                  onStatus={setStatus}
                />
              </>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete this case?"
        description={deleteTarget === null ? "" : `Deleting "${deleteTarget.name}" removes the saved case for good.`}
        confirmLabel="Delete case"
        busy={deleteBusy}
        error={deleteError}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />

      <ConfirmDialog
        open={pending !== null}
        title="Discard unsaved changes?"
        description="The case in the editor has changes that are not saved."
        confirmLabel="Discard changes"
        onConfirm={() => {
          pending?.();
          setPending(null);
        }}
        onCancel={() => setPending(null)}
      />
    </div>
  );
}
