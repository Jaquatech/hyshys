import { Link } from "react-router-dom";
import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import { READ_ONLY_TIP, useCanWrite } from "@/components/auth/auth-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ClientKey, ClientOverview } from "@/lib/api-client-keys";
import { localTime, relativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import {
  IDENTITY_LABEL,
  activeKeys,
  avatarInitial,
  avatarTone,
  identityOf,
  lastUsedText,
  prefixText,
  sparklinePoints,
} from "./clients-model";

interface ClientCardsProps {
  clients: ClientOverview[];
  expanded: string | null;
  onToggle: (name: string) => void;
  onNewKey: (name: string) => void;
  onRevoke: (key: ClientKey, client: string) => void;
}

// One card per client. A card opens its keys below it; only one card is open at a time.
export function ClientCards({ clients, expanded, onToggle, onNewKey, onRevoke }: ClientCardsProps) {
  return (
    <ul aria-label="Clients" className="grid gap-3 lg:grid-cols-2">
      {clients.map((client) => (
        <li key={client.name} className={cn(expanded === client.name && "lg:col-span-2")}>
          <ClientCard
            client={client}
            open={expanded === client.name}
            onToggle={onToggle}
            onNewKey={onNewKey}
            onRevoke={onRevoke}
          />
        </li>
      ))}
    </ul>
  );
}

// 24 hourly request counts as a line. Decorative: the count is written next to it.
export function Sparkline({ values }: { values: number[] }) {
  const width = 96;
  const height = 24;
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      aria-hidden
      data-testid="sparkline"
      className="shrink-0 overflow-visible text-hush"
    >
      <polyline
        points={sparklinePoints(values, width, height)}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

interface ClientCardProps {
  client: ClientOverview;
  open: boolean;
  onToggle: (name: string) => void;
  onNewKey: (name: string) => void;
  onRevoke: (key: ClientKey, client: string) => void;
}

function ClientCard({ client, open, onToggle, onNewKey, onRevoke }: ClientCardProps) {
  const canWrite = useCanWrite();
  const identity = identityOf(client);
  const active = activeKeys(client);
  const detailId = `client-keys-${client.name}`;
  const writeTip = canWrite ? undefined : READ_ONLY_TIP;

  return (
    <article
      aria-label={`Client ${client.name}`}
      className="glass-panel grid gap-3 rounded-xl p-4"
      onClick={() => {
        // A drag that selected text is not a click.
        if (window.getSelection()?.toString()) return;
        onToggle(client.name);
      }}
    >
      <div className="flex flex-wrap items-center gap-3">
        <span
          aria-hidden
          data-testid="avatar"
          className={cn("grid size-9 shrink-0 place-items-center rounded-full text-sm font-semibold", avatarTone(client.name))}
        >
          {avatarInitial(client.name)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-expanded={open}
              aria-controls={detailId}
              onClick={(event) => {
                // The card handles the click; the button must toggle once, so stop it here.
                event.stopPropagation();
                onToggle(client.name);
              }}
              className="flex items-center gap-1 rounded-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {open ? <ChevronDown className="size-4" aria-hidden /> : <ChevronRight className="size-4" aria-hidden />}
              {client.name}
            </button>
            <Badge variant={identity === "key" ? "default" : "warning"} data-identity={identity}>
              {IDENTITY_LABEL[identity]}
            </Badge>
          </div>
          <p className="text-xs text-text-3">
            Rule set{" "}
            <Link to="/rule-sets" className="text-hush hover:underline" onClick={(event) => event.stopPropagation()}>
              {client.rule_set}
            </Link>
          </p>
        </div>
        <div className="flex items-center gap-3 text-right">
          <Sparkline values={client.hourly} />
          <div className="text-xs text-text-3">
            <p className="text-sm font-medium tabular-nums text-foreground">{client.requests_24h}</p>
            <p>requests, 24 h</p>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-text-3">
        <p>
          {active.length === 0 ? (
            "No active key"
          ) : (
            <>
              Key <code className="font-mono">{prefixText(active[0].prefix)}</code>
              {active.length > 1 ? ` and ${active.length - 1} more` : ""}
            </>
          )}
          {" · "}
          {client.last_used_at === null ? (
            <span>never used</span>
          ) : (
            <span title={localTime(client.last_used_at)}>last used {lastUsedText(client.last_used_at)}</span>
          )}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant={identity === "header" ? "default" : "outline"}
            disabled={!canWrite}
            title={writeTip}
            aria-label={identity === "header" ? `Create key for ${client.name}` : `New key for ${client.name}`}
            onClick={(event) => {
              event.stopPropagation();
              onNewKey(client.name);
            }}
          >
            <Plus className="size-4" aria-hidden />
            {identity === "header" ? "Create key" : "New key"}
          </Button>
          <Link
            to="/rule-sets"
            className="rounded-md px-2 py-1 text-hush hover:underline"
            onClick={(event) => event.stopPropagation()}
          >
            Change rule set
          </Link>
        </div>
      </div>

      {open && (
        <div id={detailId} className="border-t border-line pt-3" onClick={(event) => event.stopPropagation()}>
          <KeysOf client={client} onNewKey={onNewKey} onRevoke={onRevoke} />
        </div>
      )}
    </article>
  );
}

interface KeysOfProps {
  client: ClientOverview;
  onNewKey: (name: string) => void;
  onRevoke: (key: ClientKey, client: string) => void;
}

// The keys of one client: a heading with "New key", then one line per key (revoked keys included).
function KeysOf({ client, onNewKey, onRevoke }: KeysOfProps) {
  const canWrite = useCanWrite();
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">Keys for {client.name}</p>
        <Button
          size="sm"
          variant="outline"
          onClick={() => onNewKey(client.name)}
          disabled={!canWrite}
          title={canWrite ? undefined : READ_ONLY_TIP}
        >
          <Plus className="size-4" aria-hidden />
          New key
        </Button>
      </div>
      {client.keys.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No keys yet. This client can still be used with HYSHYS_CLIENT_KEYS or the X-HysHys-Client header.
        </p>
      ) : (
        <ul aria-label={`Keys for ${client.name}`} className="grid gap-2">
          {client.keys.map((key) => {
            const revoked = key.revoked_at !== null;
            return (
              <li
                key={key.id}
                className={cn(
                  "flex flex-wrap items-center gap-x-6 gap-y-2 rounded-md border border-border bg-card px-3 py-2 text-sm",
                  revoked && "opacity-70",
                )}
              >
                <span className="min-w-32 font-medium">{key.label !== "" ? key.label : "(no label)"}</span>
                <code className="font-mono text-xs">{prefixText(key.prefix)}</code>
                <span className="text-muted-foreground" title={localTime(key.created_at)}>
                  created {relativeTime(key.created_at)}
                </span>
                <span className="text-muted-foreground">used {lastUsedText(key.last_used_at)}</span>
                <Badge variant={revoked ? "secondary" : "outline"}>{revoked ? "revoked" : "active"}</Badge>
                {!revoked && (
                  <Button
                    size="sm"
                    variant="destructive"
                    className="ml-auto"
                    aria-label={`Revoke key ${prefixText(key.prefix)}`}
                    disabled={!canWrite}
                    title={canWrite ? undefined : READ_ONLY_TIP}
                    onClick={() => onRevoke(key, client.name)}
                  >
                    Revoke
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
