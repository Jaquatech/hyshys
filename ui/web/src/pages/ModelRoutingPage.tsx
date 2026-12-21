import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useCanWrite } from "@/components/auth/auth-context";
import { ModelRouteDialog } from "@/components/routing/ModelRouteDialog";
import { UpstreamDialog } from "@/components/routing/UpstreamDialog";
import { ConfirmDialog } from "@/components/rules/ConfirmDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { ApiError } from "@/lib/api";
import {
  deleteModelRoute,
  deleteUpstream,
  listModelRoutes,
  listUpstreams,
  type ModelRoute,
  type Upstream,
} from "@/lib/api-model-routing";
import { listRuleSets, type RuleSet } from "@/lib/api-rule-sets";
import { errorMessage } from "@/lib/utils";

function capacityText(u: Upstream): string {
  if (u.max_concurrent === 0) return "Unlimited";
  return `Max ${u.max_concurrent} concurrent · queue ${u.max_queue} · ${u.queue_timeout_s}s wait`;
}

export function ModelRoutingPage() {
  const canWrite = useCanWrite();
  const [upstreams, setUpstreams] = useState<Upstream[] | null>(null);
  const [masterKeyConfigured, setMasterKeyConfigured] = useState(true);
  const [routes, setRoutes] = useState<ModelRoute[] | null>(null);
  const [ruleSets, setRuleSets] = useState<RuleSet[]>([]);
  const [loadError, setLoadError] = useState<{ message: string; unreachable: boolean } | null>(null);

  const [upstreamDialog, setUpstreamDialog] = useState<Upstream | null | undefined>(undefined);
  const [routeDialog, setRouteDialog] = useState<ModelRoute | null | undefined>(undefined);
  const [deleteTarget, setDeleteTarget] = useState<
    { kind: "upstream"; item: Upstream } | { kind: "route"; item: ModelRoute } | null
  >(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [upData, routeData] = await Promise.all([listUpstreams(), listModelRoutes()]);
      setMasterKeyConfigured(upData.master_key_configured);
      setUpstreams(upData.upstreams);
      setRoutes(routeData);
      setLoadError(null);
    } catch (err) {
      setLoadError({ message: errorMessage(err), unreachable: !(err instanceof ApiError) || err.status === 502 });
    }
  }, []);

  useEffect(() => {
    void load();
    listRuleSets()
      .then(setRuleSets)
      .catch(() => setRuleSets([]));
  }, [load]);

  const confirmDelete = async () => {
    if (deleteTarget === null) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      if (deleteTarget.kind === "upstream") await deleteUpstream(deleteTarget.item.id);
      else await deleteModelRoute(deleteTarget.item.id);
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setDeleteError(errorMessage(err));
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Model routing"
        purpose="Route AI models to local or cloud upstreams with bounded local queues. When a local upstream is full, requests wait and fail with 503 — never overflowing to cloud."
      />

      {loadError !== null && (
        <p role="alert" className="text-sm text-destructive">
          {loadError.unreachable
            ? "API unreachable: the admin API did not answer."
            : `Could not load model routing: ${loadError.message}`}
        </p>
      )}

      {!masterKeyConfigured && (
        <Card>
          <CardContent className="pt-4 text-sm text-muted-foreground">
            Local upstreams without an API key (such as Ollama) work immediately. Set{" "}
            <code className="font-mono">HYSHYS_MASTER_KEY</code> in <code className="font-mono">.env</code> to save
            encrypted API keys for cloud providers.
          </CardContent>
        </Card>
      )}

      <section className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-medium">Upstreams</h2>
          {canWrite && (
            <Button onClick={() => setUpstreamDialog(null)}>
              <Plus className="size-4" aria-hidden />
              New upstream
            </Button>
          )}
        </div>

        {upstreams === null && loadError === null && (
          <p className="text-sm text-muted-foreground">Loading upstreams…</p>
        )}

        {upstreams !== null && upstreams.length === 0 && (
          <Card>
            <CardContent className="grid gap-2 pt-6 text-sm text-muted-foreground">
              <p>No upstreams yet.</p>
              <p>
                Requests without a matching model route fall back to{" "}
                <code className="font-mono">HYSHYS_UPSTREAM</code>.
              </p>
            </CardContent>
          </Card>
        )}

        {upstreams !== null && upstreams.length > 0 && (
          <ul aria-label="Upstreams" className="grid gap-3 lg:grid-cols-2">
            {upstreams.map((u) => (
              <li key={u.id}>
                <article aria-label={`Upstream ${u.name}`} className="glass-panel grid gap-3 rounded-xl p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-medium">{u.name}</h3>
                        <Badge variant={u.enabled ? "default" : "outline"}>{u.enabled ? "On" : "Off"}</Badge>
                        <Badge variant={u.has_key ? "default" : "outline"}>
                          {u.has_key ? "API key set" : "No key"}
                        </Badge>
                      </div>
                      <p className="text-xs text-text-3">
                        Upstream id <code className="font-mono">{u.id}</code>
                      </p>
                    </div>
                    <div className="text-right text-xs text-text-3">
                      <p className="text-sm font-medium tabular-nums text-foreground">{u.requests_24h}</p>
                      <p>requests, 24 h</p>
                    </div>
                  </div>
                  <dl className="grid gap-1 text-sm">
                    <div className="flex flex-wrap gap-x-2">
                      <dt className="text-text-3">Base URL</dt>
                      <dd className="min-w-0 break-all font-mono text-xs">{u.base_url}</dd>
                    </div>
                    <div className="flex flex-wrap gap-x-2">
                      <dt className="text-text-3">Capacity</dt>
                      <dd className="text-xs">{capacityText(u)}</dd>
                    </div>
                  </dl>
                  {canWrite && (
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={`Edit ${u.name}`}
                        onClick={() => setUpstreamDialog(u)}
                      >
                        <Pencil className="size-4" aria-hidden />
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        aria-label={`Delete ${u.name}`}
                        onClick={() => {
                          setDeleteError(null);
                          setDeleteTarget({ kind: "upstream", item: u });
                        }}
                      >
                        <Trash2 className="size-4" aria-hidden />
                        Delete
                      </Button>
                    </div>
                  )}
                </article>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-medium">Model routes</h2>
            <p className="text-xs text-muted-foreground">
              Match order: exact model → longest <code className="font-mono">prefix*</code> →{" "}
              <code className="font-mono">*</code> catch-all → fallback{" "}
              <code className="font-mono">HYSHYS_UPSTREAM</code>.
            </p>
          </div>
          {canWrite && upstreams !== null && upstreams.length > 0 && (
            <Button onClick={() => setRouteDialog(null)}>
              <Plus className="size-4" aria-hidden />
              New model route
            </Button>
          )}
        </div>

        {routes === null && loadError === null && (
          <p className="text-sm text-muted-foreground">Loading model routes…</p>
        )}

        {routes !== null && routes.length === 0 && (
          <Card>
            <CardContent className="pt-6 text-sm text-muted-foreground">
              No model routes yet. Add an upstream first, then map model names or wildcards to it.
            </CardContent>
          </Card>
        )}

        {routes !== null && routes.length > 0 && (
          <ul aria-label="Model routes" className="grid gap-2">
            {routes.map((rt) => (
              <li key={rt.id}>
                <article
                  aria-label={`Model route ${rt.pattern}`}
                  className="glass-panel flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3"
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <code className="rounded-md border border-border bg-card px-2 py-0.5 font-mono text-xs">
                      {rt.pattern}
                    </code>
                    <span className="text-sm text-muted-foreground">→</span>
                    <span className="text-sm font-medium">{rt.upstream_name}</span>
                    {!rt.upstream_enabled && <Badge variant="warning">Upstream off</Badge>}
                    <Badge variant={rt.enabled ? "default" : "outline"}>{rt.enabled ? "On" : "Off"}</Badge>
                    <span className="text-xs text-text-3">
                      {rt.rule_set_name === null ? (
                        "Caller's rule set"
                      ) : (
                        <Link to="/rule-sets" className="text-hush hover:underline">
                          {rt.rule_set_name}
                        </Link>
                      )}
                    </span>
                  </div>
                  {canWrite && (
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={`Edit route ${rt.pattern}`}
                        onClick={() => setRouteDialog(rt)}
                      >
                        <Pencil className="size-4" aria-hidden />
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        aria-label={`Delete route ${rt.pattern}`}
                        onClick={() => {
                          setDeleteError(null);
                          setDeleteTarget({ kind: "route", item: rt });
                        }}
                      >
                        <Trash2 className="size-4" aria-hidden />
                        Delete
                      </Button>
                    </div>
                  )}
                </article>
              </li>
            ))}
          </ul>
        )}
      </section>

      <UpstreamDialog
        open={upstreamDialog !== undefined}
        upstream={upstreamDialog ?? undefined}
        masterKeyConfigured={masterKeyConfigured}
        onClose={() => setUpstreamDialog(undefined)}
        onSaved={() => {
          setUpstreamDialog(undefined);
          void load();
        }}
      />

      <ModelRouteDialog
        open={routeDialog !== undefined}
        route={routeDialog ?? undefined}
        upstreams={upstreams ?? []}
        ruleSets={ruleSets}
        onClose={() => setRouteDialog(undefined)}
        onSaved={() => {
          setRouteDialog(undefined);
          void load();
        }}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title={deleteTarget?.kind === "upstream" ? "Delete this upstream?" : "Delete this model route?"}
        description={
          deleteTarget === null
            ? ""
            : deleteTarget.kind === "upstream"
              ? `Deleting "${deleteTarget.item.name}" removes ${deleteTarget.item.id} for good.`
              : `Deleting route "${deleteTarget.item.pattern}" removes it for good.`
        }
        confirmLabel={deleteTarget?.kind === "upstream" ? "Delete upstream" : "Delete route"}
        busy={deleteBusy}
        error={deleteError}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
