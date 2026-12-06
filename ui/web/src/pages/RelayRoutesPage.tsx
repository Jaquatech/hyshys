import { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { useCanWrite } from "@/components/auth/auth-context";
import { RouteCards } from "@/components/relay/RouteCards";
import { RouteDialog } from "@/components/relay/RouteDialog";
import { ConfirmDialog } from "@/components/rules/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { ApiError } from "@/lib/api";
import { deleteRelayRoute, listRelayRoutes, type RelayRoute } from "@/lib/api-relay";
import { listRuleSets, type RuleSet } from "@/lib/api-rule-sets";
import { errorMessage } from "@/lib/utils";

// Relay routes (ui/src/routes/relay-routes.ts). The list is reloaded after every change. Works with only the API:
// the relay listener is not needed to manage routes.
export function RelayRoutesPage() {
  const canWrite = useCanWrite();
  const [routes, setRoutes] = useState<RelayRoute[] | null>(null);
  const [ruleSets, setRuleSets] = useState<RuleSet[]>([]);
  const [loadError, setLoadError] = useState<{ message: string; unreachable: boolean } | null>(null);
  // undefined: closed; null: new route; a route: edit it.
  const [dialog, setDialog] = useState<RelayRoute | null | undefined>(undefined);
  const [deleteTarget, setDeleteTarget] = useState<RelayRoute | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRoutes(await listRelayRoutes());
      setLoadError(null);
    } catch (err) {
      setLoadError({ message: errorMessage(err), unreachable: !(err instanceof ApiError) || err.status === 502 });
    }
  }, []);

  useEffect(() => {
    void load();
    // The rule set names are only for the dialog; a failed load leaves "default" as the only choice.
    listRuleSets()
      .then(setRuleSets)
      .catch(() => setRuleSets([]));
  }, [load]);

  const confirmDelete = async () => {
    if (deleteTarget === null) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await deleteRelayRoute(deleteTarget.id);
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setDeleteError(errorMessage(err));
    } finally {
      setDeleteBusy(false);
    }
  };

  const newButton = canWrite ? (
    <Button onClick={() => setDialog(null)}>
      <Plus className="size-4" aria-hidden />
      New route
    </Button>
  ) : undefined;

  return (
    <div className="grid gap-4">
      <PageHeader
        title="Relay routes"
        purpose="Clean JSON messages with your rules and pass them on to another API. Your client keeps its own authentication for the target."
        actions={newButton}
      />

      {loadError !== null && (
        <p role="alert" className="text-sm text-destructive">
          {loadError.unreachable
            ? "API unreachable: the admin API did not answer."
            : `Could not load relay routes: ${loadError.message}`}
        </p>
      )}

      {routes === null && loadError === null && <p className="text-sm text-muted-foreground">Loading routes…</p>}

      {routes !== null && routes.length === 0 && (
        <Card>
          <CardContent className="grid gap-3 pt-6 text-sm text-muted-foreground">
            <p>No relay routes yet.</p>
            <p>
              A route cleans the JSON a client sends with your rules, then passes it on to a fixed target API. The
              client keeps its own authentication for the target.
            </p>
            {newButton !== undefined && <div>{newButton}</div>}
          </CardContent>
        </Card>
      )}

      {routes !== null && routes.length > 0 && (
        <RouteCards
          routes={routes}
          onEdit={(route) => setDialog(route)}
          onDelete={(route) => {
            setDeleteError(null);
            setDeleteTarget(route);
          }}
        />
      )}

      <RouteDialog
        open={dialog !== undefined}
        route={dialog ?? undefined}
        ruleSets={ruleSets}
        onClose={() => setDialog(undefined)}
        onSaved={() => {
          setDialog(undefined);
          void load();
        }}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete this route?"
        description={
          deleteTarget === null
            ? ""
            : `Deleting "${deleteTarget.name}" removes ${deleteTarget.id} for good. Clients that call it will get 404.`
        }
        confirmLabel="Delete route"
        busy={deleteBusy}
        error={deleteError}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
