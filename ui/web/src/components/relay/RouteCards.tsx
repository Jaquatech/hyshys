import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, ChevronRight, Pencil, Trash2 } from "lucide-react";
import { useCanWrite } from "@/components/auth/auth-context";
import { CopyButton } from "@/components/debug/copy-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { RelayRoute } from "@/lib/api-relay";
import { powershellExample, routeStatus, routeUrl } from "./relay-model";

interface RouteCardsProps {
  routes: RelayRoute[];
  onEdit: (route: RelayRoute) => void;
  onDelete: (route: RelayRoute) => void;
}

// One card per route.
export function RouteCards({ routes, onEdit, onDelete }: RouteCardsProps) {
  return (
    <ul aria-label="Relay routes" className="grid gap-3 lg:grid-cols-2">
      {routes.map((route) => (
        <li key={route.id}>
          <RouteCard route={route} onEdit={onEdit} onDelete={onDelete} />
        </li>
      ))}
    </ul>
  );
}

function RouteCard({ route, onEdit, onDelete }: { route: RelayRoute } & Omit<RouteCardsProps, "routes">) {
  const canWrite = useCanWrite();
  const [open, setOpen] = useState(false);
  const status = routeStatus(route);
  const url = routeUrl(route.id);
  const exampleId = `route-example-${route.id}`;

  return (
    <article aria-label={`Route ${route.name}`} className="glass-panel grid gap-3 rounded-xl p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-medium">{route.name}</h2>
            <Badge variant={status === "On" ? "default" : status === "Dry run" ? "warning" : "outline"}>{status}</Badge>
            <Badge variant={route.require_key ? "default" : "outline"}>
              {route.require_key ? "Key required" : "No key"}
            </Badge>
          </div>
          <p className="text-xs text-text-3">
            Route id <code className="font-mono">{route.id}</code>
          </p>
        </div>
        <div className="text-right text-xs text-text-3">
          <p className="text-sm font-medium tabular-nums text-foreground">{route.requests_24h}</p>
          <p>requests, 24 h</p>
        </div>
      </div>

      <dl className="grid gap-1 text-sm">
        <div className="flex flex-wrap gap-x-2">
          <dt className="text-text-3">Target</dt>
          <dd className="min-w-0 break-all font-mono text-xs">{route.target_url}</dd>
        </div>
        <div className="flex flex-wrap gap-x-2">
          <dt className="text-text-3">Rule set</dt>
          <dd>
            <Link to="/rule-sets" className="text-hush hover:underline">
              {route.rule_set_name ?? "default"}
            </Link>
            {route.use_client_set && (
              <Badge variant="outline" className="ml-2" title="The caller's rule set is used when its key has one">
                Follows caller's set
              </Badge>
            )}
          </dd>
        </div>
        <div className="flex flex-wrap gap-x-2">
          <dt className="text-text-3">Methods</dt>
          <dd>{route.methods.join(", ")}</dd>
        </div>
      </dl>

      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 break-all rounded-md border border-border bg-card px-2 py-1 font-mono text-xs">
          {url}
        </code>
        <CopyButton text={url} label="Copy URL" />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={exampleId}
          onClick={() => setOpen((v) => !v)}
          className="flex items-center gap-1 rounded-sm text-sm text-hush focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {open ? <ChevronDown className="size-4" aria-hidden /> : <ChevronRight className="size-4" aria-hidden />}
          PowerShell example
        </button>
        {canWrite && (
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" aria-label={`Edit ${route.name}`} onClick={() => onEdit(route)}>
              <Pencil className="size-4" aria-hidden />
              Edit
            </Button>
            <Button size="sm" variant="destructive" aria-label={`Delete ${route.name}`} onClick={() => onDelete(route)}>
              <Trash2 className="size-4" aria-hidden />
              Delete
            </Button>
          </div>
        )}
      </div>

      {open && (
        <div id={exampleId} className="grid gap-2 border-t border-line pt-3">
          <pre
            aria-label={`Example for ${route.name}`}
            className="overflow-x-auto whitespace-pre-wrap break-all rounded-md border border-border bg-card p-3 font-mono text-xs"
          >
            {powershellExample(route)}
          </pre>
          <div>
            <CopyButton text={powershellExample(route)} label="Copy example" />
          </div>
        </div>
      )}
    </article>
  );
}
