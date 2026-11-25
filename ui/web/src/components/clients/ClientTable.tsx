import { Fragment } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import { READ_ONLY_TIP, useCanWrite } from "@/components/auth/auth-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ClientKey, ClientOverview } from "@/lib/api-client-keys";
import { localTime, relativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { activeKeys, lastUsedText, prefixText } from "./clients-model";

interface ClientTableProps {
  clients: ClientOverview[];
  expanded: string | null;
  onToggle: (name: string) => void;
  onNewKey: (name: string) => void;
  onRevoke: (key: ClientKey, client: string) => void;
}

// One row per client. A row opens its keys below it; only one row is open at a time.
export function ClientTable({ clients, expanded, onToggle, onNewKey, onRevoke }: ClientTableProps) {
  return (
    <Table aria-label="Clients">
      <TableHeader>
        <TableRow>
          <TableHead>Client</TableHead>
          <TableHead>Rule set</TableHead>
          <TableHead className="text-right">Active keys</TableHead>
          <TableHead>Last used</TableHead>
          <TableHead className="text-right">Requests, 24 h</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {clients.map((client) => {
          const open = expanded === client.name;
          const detailId = `client-keys-${client.name}`;
          return (
            <Fragment key={client.name}>
              <TableRow
                className="cursor-pointer"
                onClick={() => {
                  // A drag that selected text is not a click.
                  if (window.getSelection()?.toString()) return;
                  onToggle(client.name);
                }}
              >
                <TableCell>
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={detailId}
                    onClick={(event) => {
                      // The row handles the click; the arrow must toggle once, so stop it here.
                      event.stopPropagation();
                      onToggle(client.name);
                    }}
                    className="flex items-center gap-2 rounded-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {open ? <ChevronDown className="size-4" aria-hidden /> : <ChevronRight className="size-4" aria-hidden />}
                    {client.name}
                  </button>
                </TableCell>
                <TableCell>
                  <Link
                    to="/rule-sets"
                    className="text-primary hover:underline"
                    onClick={(event) => event.stopPropagation()}
                  >
                    {client.rule_set}
                  </Link>
                </TableCell>
                <TableCell className="text-right tabular-nums">{activeKeys(client).length}</TableCell>
                <TableCell>
                  {client.last_used_at === null ? (
                    <span className="text-muted-foreground">never</span>
                  ) : (
                    <span title={localTime(client.last_used_at)}>{lastUsedText(client.last_used_at)}</span>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">{client.requests_24h}</TableCell>
              </TableRow>
              {open && (
                <TableRow id={detailId}>
                  <TableCell colSpan={5} className="bg-muted/30 whitespace-normal">
                    <KeysOf client={client} onNewKey={onNewKey} onRevoke={onRevoke} />
                  </TableCell>
                </TableRow>
              )}
            </Fragment>
          );
        })}
      </TableBody>
    </Table>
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
    <div className="grid gap-3 py-2">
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
